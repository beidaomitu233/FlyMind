# TASK-014 memory acceptance orchestrator (runs as root in WSL).
# quick mode: TASK014_QUICK=1 shortens idle/edit phases for harness shakedown.
set -u
source /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-cgroup-acceptance-lib.sh
HOME_COPY=/home/muser/flymind-acc
OUT=/home/muser/acc-out/memory
mkdir -p $OUT
chown -R muser:muser /home/muser/acc-out 2>/dev/null

# Sync the versioned harness into the measurement copy. The whole source tree is
# normally synchronized first by task-014-wsl-sync-final.sh; these two copies keep
# shakedown runs honest even when only the harness changed afterwards.
cp /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-fixture-server.mjs $HOME_COPY/scripts/probes/task-014-fixture-server.mjs
cp /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-memory-scenarios.mjs $HOME_COPY/scripts/probes/task-014-memory-scenarios.mjs
chown muser:muser $HOME_COPY/scripts/probes/task-014-*.mjs

cgroup_setup
# The measured product tree gets the real combined-service budget. This fixture
# only contains the application/renderer portion, so passing it is necessary but
# not sufficient for the full application+gateway+Java acceptance.
cgroup_set_stack_budget 1073741824
trap 'cgroup_sample_stop 2>/dev/null; cgroup_teardown 2>/dev/null' EXIT
cgroup_sample_start /tmp/cg-memory.txt

# 1) boot fixture server inside stack cgroup
cat > /home/muser/run-server.sh <<'RUNEOF'
#!/bin/bash
cd /home/muser/flymind-acc
export FLYMIND_MEMORY_PROFILE=compact-1g
export FLYMIND_RESOURCES_DIR=/home/muser/flymind-acc/resources
export NODE_OPTIONS=--max-old-space-size=256
export MALLOC_ARENA_MAX=2
exec /usr/local/bin/node scripts/probes/task-014-fixture-server.mjs --port 17814 --spa dist
RUNEOF
chmod +x /home/muser/run-server.sh
chown muser:muser /home/muser/run-server.sh
rm -f /home/muser/server-ready.log
SPID=$(cgroup_exec stack "/bin/bash /home/muser/run-server.sh > /home/muser/server-ready.log 2>&1")
echo "server launcher pid $SPID captured, waiting for ready"
for i in $(seq 1 24); do
  sleep 1
  grep -q '"ready":true' /home/muser/server-ready.log 2>/dev/null && break
done
if ! grep -q '"ready":true' /home/muser/server-ready.log 2>/dev/null; then
  echo "SERVER FAILED TO BOOT:"; cat /home/muser/server-ready.log | head -10
  cgroup_teardown
  exit 1
fi
echo "server ready: $(cat /home/muser/server-ready.log | head -1 | cut -c1-120)"

# 2) boot driver inside client cgroup
QUICKENV=""
[ "${TASK014_QUICK:-}" = "1" ] && QUICKENV="TASK014_SCENARIO=quick"
cat > /home/muser/run-driver.sh <<RUNEOF
#!/bin/bash
cd /home/muser/flymind-acc
export TASK014_SERVER_ORIGIN=http://127.0.0.1:17814
export FLYMIND_PROBE_OUTPUT=/home/muser/acc-out/memory
export FLYMIND_RESOURCES_DIR=/home/muser/flymind-acc/resources
export $QUICKENV
exec /usr/local/bin/node --import tsx scripts/probes/task-014-memory-scenarios.mjs
RUNEOF
chmod +x /home/muser/run-driver.sh
chown muser:muser /home/muser/run-driver.sh
cgroup_exec client "/bin/bash /home/muser/run-driver.sh > /home/muser/driver.log 2>&1"
DPID=$(pgrep -f task-014-memory-scenarios | head -1)
echo "driver started $(date +%H:%M), waiting"
for i in $(seq 1 400); do
  sleep 10
  grep -q "MEMORY-SCENARIOS-RESULT" /home/muser/driver.log 2>/dev/null && break
  pgrep -f task-014-memory-scenarios >/dev/null 2>&1 || break
done
sleep 1
cgroup_sample_stop
echo "=== driver tail:"
tail -5 /home/muser/driver.log 2>/dev/null
echo "=== cgroup evidence:"
cgroup_report
echo "stack peak MB: $(( $(awk '{print $3}' /tmp/cg-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "machine peak MB: $(( $(awk '{print $7}' /tmp/cg-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "client peak (max sampled) MB: $(( $(awk '{print $4}' /tmp/cg-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "external peak (max sampled) MB: $(( $(awk '{print $6}' /tmp/cg-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
cp /tmp/cg-memory.txt /home/muser/acc-out/memory/cgroup-timeline.txt 2>/dev/null
cp /home/muser/driver.log /home/muser/acc-out/memory/driver.log 2>/dev/null
cp /home/muser/server-ready.log /home/muser/acc-out/memory/server.log 2>/dev/null
SERVER_IDENTITY_OK=0
if [ -n "$SPID" ] && kill -0 "$SPID" 2>/dev/null && tr '\0' ' ' < /proc/$SPID/cmdline 2>/dev/null | grep -q 'task-014-fixture-server'; then SERVER_IDENTITY_OK=1; fi
echo "server identity continuous: $SERVER_IDENTITY_OK pid=$SPID" | tee /home/muser/acc-out/memory/server-identity.txt
# Stop the fixture server gracefully so hidden renderers/export workers close with it.
pkill -TERM -f task-014-fixture-server 2>/dev/null
for i in $(seq 1 10); do
  pgrep -f task-014-fixture-server >/dev/null 2>&1 || break
  sleep 1
done
pkill -KILL -f task-014-fixture-server 2>/dev/null
cgroup_teardown
trap - EXIT
echo "memory acceptance run done $(date +%H:%M)"
