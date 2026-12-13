#!/bin/bash
# Fetch Ubuntu base libraries absent from the Python probe image, into a new
# dedicated test directory. This does not install packages on the host.
set -euo pipefail
test "$(id -u)" = 0
test -d /out
test -z "$(ls -A /out)"
mkdir -p /tmp/flymind-base/lists/partial /tmp/flymind-base/download
apt-get -o APT::Sandbox::User=root -o Dir::State::lists=/tmp/flymind-base/lists update -qq
cd /tmp/flymind-base/download
apt-get -o APT::Sandbox::User=root -o Dir::State::lists=/tmp/flymind-base/lists download libexpat1 libpcre3 libgcrypt20
for package in ./*.deb; do
 test -f "$package"
 dpkg-deb --fsys-tarfile "$package" | tar -x --no-same-owner --no-same-permissions -C /out
done
printf 'BASE_LIBRARIES_DOWNLOADED\n'
