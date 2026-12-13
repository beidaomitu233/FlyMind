# TASK-014 full-stack memory acceptance orchestrator (runs as root in WSL).
# Topology: machine/stack = Java control plane + application + gateway + every
# render descendant under one 1 GiB cgroup budget; machine/external = real
# MySQL/Redis dependencies recorded separately; machine/client = browser driver.
# quick mode (TASK014_QUICK=1) is only a harness shakedown, never acceptance.
set -u
source /mnt/d/AIBuilder/PM/flyMind/scripts/probes/task-014-cgroup-acceptance-lib.sh
HOME_COPY=/home/muser/flymind-acc
OUT=/home/muser/acc-out/fullstack-memory
RUNROOT=/home/muser/task014-fullstack-runtime
MYSQL_PORT=23306
REDIS_PORT=26379
JAVA_PORT=28080
APP_PORT=25192
GATEWAY_PORT=25193
PUBLIC_ORIGIN=http://127.0.0.1:$APP_PORT

for cmd in mysqld mysql redis-server redis-cli java curl sha256sum; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "missing required isolated dependency command: $cmd" >&2
    exit 1
  fi
done
mkdir -p "$OUT"
chown -R muser:muser /home/muser/acc-out 2>/dev/null

# Fresh isolated database/data root every run. The path is fixed and dedicated;
# refuse any expansion mistake before deleting it.
if [ "$RUNROOT" != "/home/muser/task014-fullstack-runtime" ]; then echo 'unsafe RUNROOT' >&2; exit 1; fi
rm -rf -- "$RUNROOT"
mkdir -p "$RUNROOT/mysql-data" "$RUNROOT/app-data" "$RUNROOT/logs"
if [ ! -f "$HOME_COPY/control-plane/system-admin.jar" ]; then
  mkdir -p "$HOME_COPY/control-plane"
  cp /mnt/d/AIBuilder/PM/flyMind/integrations/xinghui-admin/backend/system-admin/target/system-admin.jar "$HOME_COPY/control-plane/system-admin.jar"
fi
cp "$HOME_COPY/control-plane/system-admin.jar" "$RUNROOT/system-admin.jar"
JAR_SHA=$(sha256sum "$RUNROOT/system-admin.jar" | awk '{print $1}')
echo "$JAR_SHA  system-admin.jar" > "$OUT/jar-sha256.txt"
chown -R muser:muser "$RUNROOT"

# Initialize a throwaway MySQL datadir outside the measured cgroups. Only the
# long-running service processes join machine/external for the measured run.
if ! mysqld --no-defaults --initialize-insecure --user=muser --datadir="$RUNROOT/mysql-data" >"$RUNROOT/logs/mysql-init.log" 2>&1; then
  echo 'mysql initialization failed:' >&2
  tail -30 "$RUNROOT/logs/mysql-init.log" >&2
  exit 1
fi
chown -R muser:muser "$RUNROOT"

cgroup_setup
cgroup_set_stack_budget 1073741824

DB_PASSWORD='task014-control-plane-db-password'
BOOTSTRAP_PASSWORD='task014-bootstrap-password'
JWT_SECRET='task014-jwt-secret-0123456789abcdef0123456789abcdef'
GATEWAY_KEY='task014-gateway-key-0123456789abcdef0123456789abcdef'
MYSQLD_PID=''
REDIS_PID=''
JAVA_PID=''
APP_PID=''
GATEWAY_PID=''
DRIVER_PID=''

stop_pid(){ pid=$1; [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null || true; }
wait_pid(){ pid=$1; [ -z "$pid" ] && return 0; for i in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.5; done; kill -KILL "$pid" 2>/dev/null || true; }
cleanup(){
  cgroup_sample_stop 2>/dev/null
  cp /tmp/cg-fullstack-memory.txt "$OUT/cgroup-timeline.txt" 2>/dev/null
  for log in driver java application gateway mysqld redis mysql-init; do cp "$RUNROOT/logs/$log.log" "$OUT/$log.log" 2>/dev/null; done
  stop_pid "$DRIVER_PID"
  stop_pid "$GATEWAY_PID"; stop_pid "$APP_PID"; stop_pid "$JAVA_PID"
  stop_pid "$REDIS_PID"; stop_pid "$MYSQLD_PID"
  wait_pid "$DRIVER_PID"; wait_pid "$GATEWAY_PID"; wait_pid "$APP_PID"; wait_pid "$JAVA_PID"; wait_pid "$REDIS_PID"; wait_pid "$MYSQLD_PID"
  cgroup_teardown 2>/dev/null
}
trap cleanup EXIT

cgroup_sample_start /tmp/cg-fullstack-memory.txt

# 1) External MySQL and Redis. They share the fixed machine envelope but are
# deliberately outside the 1 GiB product budget and recorded as external lines.
cat > "$RUNROOT/run-mysql.sh" <<RUNEOF
#!/bin/bash
exec /usr/sbin/mysqld --no-defaults --user=muser --datadir=$RUNROOT/mysql-data --socket=$RUNROOT/mysql.sock --pid-file=$RUNROOT/mysql.pid --log-error=$RUNROOT/logs/mysqld.log --bind-address=127.0.0.1 --port=$MYSQL_PORT --mysqlx=OFF --performance_schema=OFF --max_connections=30 --table_open_cache=64 --tmp_table_size=8M --max_heap_table_size=8M --thread_cache_size=8 --innodb_buffer_pool_size=32M --innodb_log_buffer_size=8M --innodb_redo_log_capacity=32M
RUNEOF
chmod 700 "$RUNROOT/run-mysql.sh"
chown muser:muser "$RUNROOT/run-mysql.sh"
MYSQLD_PID=$(cgroup_exec external "/bin/bash $RUNROOT/run-mysql.sh")
echo "mysqld launcher pid $MYSQLD_PID"
for i in $(seq 1 100); do
  mysql --protocol=socket --socket="$RUNROOT/mysql.sock" -uroot -e 'SELECT 1' >/dev/null 2>&1 && break
  sleep 0.5
done
if ! mysql --protocol=socket --socket="$RUNROOT/mysql.sock" -uroot -e 'SELECT 1' >/dev/null 2>&1; then
  echo 'mysql failed to start:'; tail -40 "$RUNROOT/logs/mysqld.log" 2>/dev/null
  exit 1
fi
mysql --protocol=socket --socket="$RUNROOT/mysql.sock" -uroot <<SQL
CREATE DATABASE flymind_control CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'flymind_ci'@'%' IDENTIFIED BY '$DB_PASSWORD';
GRANT ALL PRIVILEGES ON flymind_control.* TO 'flymind_ci'@'%';
FLUSH PRIVILEGES;
SQL

cat > "$RUNROOT/run-redis.sh" <<RUNEOF
#!/bin/bash
exec /usr/bin/redis-server --bind 127.0.0.1 --port $REDIS_PORT --dir $RUNROOT --dbfilename redis-dump.rdb --save '' --appendonly no --maxmemory 64mb --maxmemory-policy noeviction
RUNEOF
chmod 700 "$RUNROOT/run-redis.sh"
chown muser:muser "$RUNROOT/run-redis.sh"
REDIS_PID=$(cgroup_exec external "/bin/bash $RUNROOT/run-redis.sh >$RUNROOT/logs/redis.log 2>&1")
echo "redis launcher pid $REDIS_PID"
for i in $(seq 1 60); do
  redis-cli -h 127.0.0.1 -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG && break
  sleep 0.5
done
redis-cli -h 127.0.0.1 -p "$REDIS_PORT" ping >/dev/null 2>&1 || { echo 'redis failed to start'; cat "$RUNROOT/logs/redis.log"; exit 1; }

# 2) Java control plane inside the measured product budget, using the exact
# compact heap contract now present in both production service definitions.
JDBC_URL="jdbc:mysql://127.0.0.1:$MYSQL_PORT/flymind_control?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
cat > "$RUNROOT/run-java.sh" <<RUNEOF
#!/bin/bash
cd $RUNROOT
export ADMIN_BIND_ADDRESS=127.0.0.1
export ADMIN_PORT=$JAVA_PORT
export ADMIN_DB_JDBC_URL='$JDBC_URL'
export ADMIN_DB_USER=flymind_ci
export ADMIN_DB_PASSWORD='$DB_PASSWORD'
export SPRING_FLYWAY_URL='$JDBC_URL'
export SPRING_FLYWAY_USER=flymind_ci
export SPRING_FLYWAY_PASSWORD='$DB_PASSWORD'
export ADMIN_REDIS_HOST=127.0.0.1
export ADMIN_REDIS_PORT=$REDIS_PORT
export ADMIN_REDIS_PASSWORD=
export ADMIN_REDIS_DATABASE=0
export JWT_SECRET='$JWT_SECRET'
export FLYMIND_GATEWAY_KEY='$GATEWAY_KEY'
export FLYMIND_CLOUD_PUBLIC_ORIGIN='$PUBLIC_ORIGIN'
export FLYMIND_APP_TENANT_ID=flymind-app
export FLYMIND_BOOTSTRAP_PHONE=13800000099
export FLYMIND_BOOTSTRAP_PASSWORD='$BOOTSTRAP_PASSWORD'
export MALLOC_ARENA_MAX=2
exec /usr/bin/java -Dfile.encoding=UTF-8 -Xmx256m -Xss512k -XX:MaxMetaspaceSize=128m -XX:ReservedCodeCacheSize=32m -XX:MaxDirectMemorySize=16m -XX:+UseSerialGC -jar $RUNROOT/system-admin.jar --captcha.enabled=false --flymind.bootstrap.enabled=true
RUNEOF
chmod 700 "$RUNROOT/run-java.sh"
chown muser:muser "$RUNROOT/run-java.sh"
JAVA_PID=$(cgroup_exec stack "/bin/bash $RUNROOT/run-java.sh >$RUNROOT/logs/java.log 2>&1")
echo "java launcher pid $JAVA_PID"
for i in $(seq 1 360); do
  curl -fsS -H "X-FlyMind-Gateway-Key: $GATEWAY_KEY" "http://127.0.0.1:$JAVA_PORT/internal/flymind/readyz" >"$RUNROOT/java-ready.json" 2>/dev/null && break
  kill -0 "$JAVA_PID" 2>/dev/null || break
  sleep 0.5
done
if [ ! -s "$RUNROOT/java-ready.json" ]; then
  echo 'java control plane failed to become ready:'; tail -80 "$RUNROOT/logs/java.log" 2>/dev/null
  exit 1
fi
cp "$RUNROOT/java-ready.json" "$OUT/java-ready.json"
{
  echo "memory.current $(cat /sys/fs/cgroup/task014-machine/stack/memory.current 2>/dev/null)"
  echo "memory.peak $(cat /sys/fs/cgroup/task014-machine/stack/memory.peak 2>/dev/null)"
  cat /sys/fs/cgroup/task014-machine/stack/memory.stat 2>/dev/null
} > "$OUT/pre-application-stack-memory.txt"
echo "java ready: $(cat "$RUNROOT/java-ready.json" | cut -c1-160); stack before app MB=$(( $(cat /sys/fs/cgroup/task014-machine/stack/memory.current 2>/dev/null || echo 0) / 1048576 ))"

# 3) Production-shaped compiled application inside the same budget.
cat > "$RUNROOT/run-app.sh" <<RUNEOF
#!/bin/bash
cd $HOME_COPY
export FLYMIND_CLOUD_PUBLIC_ORIGIN=$PUBLIC_ORIGIN
export FLYMIND_CLOUD_CONTROL_PLANE_URL=http://127.0.0.1:$JAVA_PORT
export FLYMIND_CLOUD_DATA_DIR=$RUNROOT/app-data
export FLYMIND_CLOUD_BIND=127.0.0.1
export FLYMIND_CLOUD_PORT=$APP_PORT
export FLYMIND_CLOUD_DRAIN_MS=60000
export FLYMIND_CLOUD_DEV_LOOPBACK=1
export FLYMIND_GATEWAY_KEY='$GATEWAY_KEY'
export FLYMIND_MEMORY_PROFILE=compact-1g
export FLYMIND_RESOURCES_DIR=$HOME_COPY/resources
export NODE_OPTIONS=--max-old-space-size=256
export MALLOC_ARENA_MAX=2
/usr/local/bin/node --input-type=module -e "import {readFileSync} from 'node:fs';import {availableHeavyMemory} from './lib/server/heavy-work/resources.js';console.log('prestartAvailableBytes',await availableHeavyMemory(),'selfCgroup',readFileSync('/proc/self/cgroup','utf8').trim())" >&2
exec /usr/local/bin/node lib/server/cloud/start.js
RUNEOF
chmod 700 "$RUNROOT/run-app.sh"
chown muser:muser "$RUNROOT/run-app.sh"
APP_PID=$(cgroup_exec stack "/bin/bash $RUNROOT/run-app.sh >$RUNROOT/logs/application.log 2>&1")
echo "application launcher pid $APP_PID"
for i in $(seq 1 180); do
  curl -fsS "$PUBLIC_ORIGIN/readyz" >"$RUNROOT/app-ready.json" 2>/dev/null && break
  kill -0 "$APP_PID" 2>/dev/null || break
  sleep 0.5
done
if [ ! -s "$RUNROOT/app-ready.json" ]; then
  echo 'application failed to become ready:'; tail -80 "$RUNROOT/logs/application.log" 2>/dev/null
  exit 1
fi
cp "$RUNROOT/app-ready.json" "$OUT/app-ready.json"
echo "application ready: $(cat "$RUNROOT/app-ready.json" | cut -c1-160)"

# 4) Stable MCP gateway is resident in the same measured product tree. Browser
# editing does not route through it, matching production; its resident cost counts.
cat > "$RUNROOT/run-gateway.sh" <<RUNEOF
#!/bin/bash
cd $HOME_COPY
export FLYMIND_CLOUD_PUBLIC_ORIGIN=$PUBLIC_ORIGIN
export FLYMIND_CLOUD_APPLICATION_ORIGIN=http://127.0.0.1:$APP_PORT
export FLYMIND_CLOUD_CONTROL_PLANE_URL=http://127.0.0.1:$JAVA_PORT
export FLYMIND_GATEWAY_BIND=127.0.0.1
export FLYMIND_GATEWAY_PORT=$GATEWAY_PORT
export FLYMIND_GATEWAY_DRAIN_MS=60000
export FLYMIND_CLOUD_DEV_LOOPBACK=1
export FLYMIND_GATEWAY_KEY='$GATEWAY_KEY'
export NODE_OPTIONS=--max-old-space-size=128
export MALLOC_ARENA_MAX=2
exec /usr/local/bin/node lib/server/cloud/mcp-gateway-start.js
RUNEOF
chmod 700 "$RUNROOT/run-gateway.sh"
chown muser:muser "$RUNROOT/run-gateway.sh"
GATEWAY_PID=$(cgroup_exec stack "/bin/bash $RUNROOT/run-gateway.sh >$RUNROOT/logs/gateway.log 2>&1")
echo "gateway launcher pid $GATEWAY_PID"
for i in $(seq 1 80); do
  curl -fsS "http://127.0.0.1:$GATEWAY_PORT/.well-known/oauth-authorization-server" >"$RUNROOT/gateway-metadata.json" 2>/dev/null && break
  kill -0 "$GATEWAY_PID" 2>/dev/null || break
  sleep 0.5
done
if [ ! -s "$RUNROOT/gateway-metadata.json" ]; then
  echo 'gateway failed to become ready:'; tail -80 "$RUNROOT/logs/gateway.log" 2>/dev/null
  exit 1
fi
cp "$RUNROOT/gateway-metadata.json" "$OUT/gateway-metadata.json"
echo "gateway ready"

# 5) Real browser driver in the separate client cgroup. It registers a fresh
# isolated account through the real application/control-plane path, then performs
# the same idle/edit/export scenario as the fixture harness.
SCENARIO_VALUE=""
[ "${TASK014_QUICK:-}" = "1" ] && SCENARIO_VALUE="quick"
cat > "$RUNROOT/run-driver.sh" <<RUNEOF
#!/bin/bash
cd $HOME_COPY
export TASK014_SERVER_ORIGIN=$PUBLIC_ORIGIN
export TASK014_AUTH_MODE=real-control-plane
export FLYMIND_PROBE_OUTPUT=$OUT
export FLYMIND_RESOURCES_DIR=$HOME_COPY/resources
export TASK014_SCENARIO='$SCENARIO_VALUE'
exec /usr/local/bin/node --import tsx scripts/probes/task-014-memory-scenarios.mjs
RUNEOF
chmod 700 "$RUNROOT/run-driver.sh"
chown muser:muser "$RUNROOT/run-driver.sh"
DRIVER_PID=$(cgroup_exec client "/bin/bash $RUNROOT/run-driver.sh >$RUNROOT/logs/driver.log 2>&1")
echo "driver started $(date +%H:%M), waiting"
for i in $(seq 1 420); do
  sleep 10
  grep -q "MEMORY-SCENARIOS-RESULT" "$RUNROOT/logs/driver.log" 2>/dev/null && break
  kill -0 "$DRIVER_PID" 2>/dev/null || break
done
sleep 1
cgroup_sample_stop

echo "=== driver tail:"
tail -8 "$RUNROOT/logs/driver.log" 2>/dev/null
echo "=== cgroup evidence:"
cgroup_report
echo "stack peak MB: $(( $(awk '{print $3}' /tmp/cg-fullstack-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "machine peak MB: $(( $(awk '{print $7}' /tmp/cg-fullstack-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "client peak (max sampled) MB: $(( $(awk '{print $4}' /tmp/cg-fullstack-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
echo "external peak (max sampled) MB: $(( $(awk '{print $6}' /tmp/cg-fullstack-memory.txt 2>/dev/null | sort -n | tail -1) / 1048576 ))"
cp /tmp/cg-fullstack-memory.txt "$OUT/cgroup-timeline.txt" 2>/dev/null
cp "$RUNROOT/logs/driver.log" "$OUT/driver.log" 2>/dev/null
for log in java application gateway mysqld redis mysql-init; do cp "$RUNROOT/logs/$log.log" "$OUT/$log.log" 2>/dev/null; done

# Exact-PID continuity is the restart oracle because cloud health deliberately
# exposes workspace rather than instance identity.
identity_ok=1
for pair in "java:$JAVA_PID:system-admin.jar" "application:$APP_PID:cloud/start.js" "gateway:$GATEWAY_PID:mcp-gateway-start.js" "mysql:$MYSQLD_PID:mysqld" "redis:$REDIS_PID:redis-server"; do
  name=${pair%%:*}; rest=${pair#*:}; pid=${rest%%:*}; needle=${rest#*:}
  ok=0
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q "$needle"; then ok=1; fi
  echo "$name pid=$pid continuous=$ok" | tee -a "$OUT/process-identity.txt"
  [ "$ok" = 1 ] || identity_ok=0
done
echo "process identity continuous: $identity_ok" | tee -a "$OUT/process-identity.txt"

# Graceful reverse-order stop; cleanup trap handles failures as well.
stop_pid "$GATEWAY_PID"; stop_pid "$APP_PID"; stop_pid "$JAVA_PID"; stop_pid "$REDIS_PID"; stop_pid "$MYSQLD_PID"
wait_pid "$GATEWAY_PID"; wait_pid "$APP_PID"; wait_pid "$JAVA_PID"; wait_pid "$REDIS_PID"; wait_pid "$MYSQLD_PID"
cgroup_teardown
trap - EXIT
echo "full-stack memory acceptance run done $(date +%H:%M)"
