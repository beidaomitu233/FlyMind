#!/bin/bash
# Disposable container only. Ubuntu apt verifies signed indexes and package
# hashes. /out must be a fresh, dedicated test directory, never an app root.
set -euo pipefail
test "$(id -u)" = 0
test -d /out
test -z "$(ls -A /out)"
export DEBIAN_FRONTEND=noninteractive
mkdir -p /tmp/flymind-apt/lists/partial /tmp/flymind-apt/archives/partial
apt=(apt-get -o APT::Sandbox::User=root -o Dir::State::lists=/tmp/flymind-apt/lists -o Dir::Cache::archives=/tmp/flymind-apt/archives)
"${apt[@]}" update -qq
"${apt[@]}" install -y --download-only --no-install-recommends \
  libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 \
  libdbus-1-3 libdrm2 libegl1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 \
  libpango-1.0-0 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxdamage1 \
  libxext6 libxfixes3 libxrandr2 libxshmfence1 libfontconfig1 libfreetype6
count=0
for package in /tmp/flymind-apt/archives/*.deb; do
  test -f "$package" || continue
  dpkg-deb --fsys-tarfile "$package" | tar -x --no-same-owner --no-same-permissions -C /out
  count=$((count+1))
done
test "$count" -gt 0
printf 'DOWNLOADED_PACKAGES=%s\n' "$count"
