# TASK-014 opening-performance formal acceptance orchestrator (runs as root in WSL).
# The production-shaped loopback application runs in machine/stack while the
# Playwright/Chromium user driver runs in machine/client. This prevents client
# memory from being mistaken for product memory and still constrains the whole
# machine to four cores/4 GiB. Serial cgroup-only measurement; no production.
set -u
source /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-cgroup-acceptance-lib.sh
HOME_COPY=/home/muser/flymind-acc
OUT=/home/muser/acc-out/opening
PORT=17815
mkdir -p "$OUT"
chown -R muser:muser /home/muser/acc-out 2>/dev/null

COLD=${TASK014_COLD_ITERATIONS:-30}
WARM=${TASK014_WARM_ITERATIONS:-30}

# Keep the interpreted harness current without rebuilding the compiled product.
cp /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-opening-performance.mjs "$HOME_COPY/scripts/probes/task-014-opening-performance.mjs"
cp /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-fixture-server.mjs "$HOME_COPY/scripts/probes/task-014-fixture-server.mjs"
chown muser:muser "$HOME_COPY/scripts/probes/task-014-opening-performance.mjs" "$HOME_COPY/scripts/probes/task-014-fixture-server.mjs"

SERVER_PID=''
DRIVER_PID=''
stop_pid(){ pid=$1; [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null || true; }
wait_pid(){ pid=$1; [ -z "$pid" ] && return 0; for i in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.5; done; kill -KILL "$pid" 2>/dev/null || true; }
cleanup(){
  cgroup_sample_stop 2>/dev/null
  stop_pid "$DRIVER_PID"; stop_pid "$SERVER_PID"
  wait_pid "$DRIVER_PID"; wait_pid "$SERVER_PID"
  cgroup_teardown 2>/dev/null
}
trap cleanup EXIT

cgroup_setup
cgroup_sample_start /tmp/cg-opening.txt

cat > /home/muser/run-opening-server.sh <<RUNEOF
#!/bin/bash
cd $HOME_COPY
export FLYMIND_MEMORY_PROFILE=compact-1g
export FLYMIND_RESOURCES_DIR=$HOME_COPY/resources
export NODE_OPTIONS=--max-old-space-size=256
export MALLOC_ARENA_MAX=2
exec /usr/local/bin/node scripts/probes/task-014-fixture-server.mjs --port $PORT --spa dist
RUNEOF
chmod +x /home/muser/run-opening-server.sh
chown muser:muser /home/muser/run-opening-server.sh
SERVER_PID=$(cgroup_exec stack "/bin/bash /home/muser/run-opening-server.sh > /home/muser/opening-server.log 2>&1")
echo "opening server launcher pid $SERVER_PID captured, waiting for ready"
for i in $(seq 1 80); do
  sleep 0.5
  grep -q '"ready":true' /home/muser/opening-server.log 2>/dev/null && break
done
if ! grep -q '"ready":true' /home/muser/opening-server.log 2>/dev/null; then
  echo "SERVER FAILED TO BOOT:"
  cat /home/muser/opening-server.log 2>/dev/null
  exit 1
fi
echo "server ready: $(cat /home/muser/opening-server.log | head -1)"

cat > /home/muser/run-opening-driver.sh <<RUNEOF
#!/bin/bash
cd $HOME_COPY
export FLYMIND_MEMORY_PROFILE=compact-1g
export FLYMIND_RESOURCES_DIR=$HOME_COPY/resources
export FLYMIND_PROBE_OUTPUT=$OUT
export TASK014_SERVER_ORIGIN=http://127.0.0.1:$PORT
exec /usr/local/bin/node --import tsx scripts/probes/task-014-opening-performance.mjs --iterations $WARM --cold-iterations $COLD
RUNEOF
chmod +x /home/muser/run-opening-driver.sh
chown muser:muser /home/muser/run-opening-driver.sh
DRIVER_PID=$(cgroup_exec client "/bin/bash /home/muser/run-opening-driver.sh > /home/muser/opening-probe.log 2>&1")
echo "opening driver started $(date +%H:%M), warm=$WARM cold=$COLD per sample"
# generous ceiling: 60 cold sessions + 60 warm cycles in fixed env
for i in $(seq 1 720); do
  sleep 10
  grep -q "OPENING-PERFORMANCE-RESULT\|OPENING-RESULT" /home/muser/opening-probe.log 2>/dev/null && break
  kill -0 "$DRIVER_PID" 2>/dev/null || break
done
sleep 1
cgroup_sample_stop

echo "=== probe tail:"
tail -8 /home/muser/opening-probe.log 2>/dev/null
echo "=== cgroup evidence:"
cgroup_report
echo "stack peak MB: $(( $(awk '{print $3}' /tmp/cg-opening.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "machine peak MB: $(( $(awk '{print $7}' /tmp/cg-opening.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "client peak (max sampled) MB: $(( $(awk '{print $4}' /tmp/cg-opening.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
cp /tmp/cg-opening.txt "$OUT/cgroup-timeline.txt" 2>/dev/null
cp /home/muser/opening-probe.log "$OUT/opening-probe.log" 2>/dev/null
cp /home/muser/opening-server.log "$OUT/opening-server.log" 2>/dev/null

identity=0
if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null && tr '\0' ' ' < "/proc/$SERVER_PID/cmdline" 2>/dev/null | grep -q 'task-014-fixture-server.mjs'; then identity=1; fi
echo "server identity continuous: $identity pid=$SERVER_PID" | tee "$OUT/process-identity.txt"

stop_pid "$DRIVER_PID"; stop_pid "$SERVER_PID"
wait_pid "$DRIVER_PID"; wait_pid "$SERVER_PID"
cgroup_teardown
trap - EXIT
echo "opening acceptance run done $(date +%H:%M)"
