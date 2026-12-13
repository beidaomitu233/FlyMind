# Sync the final integrated Windows working tree into the WSL measurement copy.
# Runs as root in WSL. Only measurement-relevant trees are copied; node_modules
# stays Linux-native. After sync, rebuilds dist+lib inside WSL.
set -u
SRC=/mnt/d/AIBuilder/PM/flyMind
DST=/home/muser/flymind-acc

for d in src server scripts tests resources/drawio resources/fonts resources/icons public; do
  if [ -d "$SRC/$d" ]; then
    mkdir -p "$DST/$d"
    cp -rf "$SRC/$d/." "$DST/$d/" || echo "SYNC-FAIL $d"
    echo "synced $d"
  fi
done
for f in package.json package-lock.json tsconfig.json vite.config.ts index.html; do
  [ -f "$SRC/$f" ] && cp -f "$SRC/$f" "$DST/$f" && echo "synced $f"
done
# extra tsconfig-ish files actually present
for f in "$SRC"/tsconfig*.json; do
  [ -f "$f" ] && cp -f "$f" "$DST/" && echo "synced $(basename $f)"
done
# resources root-level extras (browser check etc.) without clobbering Linux chromium
if [ -d "$SRC/resources/browsers" ]; then echo "note: windows browsers present in src copy - not synced (linux chromium preserved)"; fi
# The backend Java artifact is platform-independent. Copy the current target jar
# explicitly because the integrations source tree is otherwise not part of the
# measurement replica. Its sha256 is recorded by the full-stack harness.
if [ -f "$SRC/integrations/xinghui-admin/backend/system-admin/target/system-admin.jar" ]; then
  mkdir -p "$DST/control-plane"
  cp -f "$SRC/integrations/xinghui-admin/backend/system-admin/target/system-admin.jar" "$DST/control-plane/system-admin.jar"
  echo "synced control-plane/system-admin.jar $(sha256sum "$DST/control-plane/system-admin.jar" | cut -c1-16)"
fi
chown -R muser:muser "$DST/src" "$DST/server" "$DST/scripts" "$DST/tests" "$DST/resources" "$DST/control-plane" 2>/dev/null
chown muser:muser "$DST"/*.json "$DST"/*.ts "$DST"/*.html 2>/dev/null

echo "=== building dist+lib in WSL"
cd "$DST"
su muser -s /bin/bash -c "cd /home/muser/flymind-acc && /usr/local/bin/node /usr/local/lib/node_modules/npm/bin/npm-cli.js run build" > /home/muser/acc-build.log 2>&1
echo "build exit=$? tail:"
tail -3 /home/muser/acc-build.log
ls -la "$DST/dist/index.html" "$DST/lib/bin/flymind.mjs" 2>&1 | head -3
echo "sync+build done $(date +%H:%M)"
