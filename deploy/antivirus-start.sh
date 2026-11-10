#!/bin/sh
set -eu
# Cold volumes may contain dated image signatures. Update before starting a fail-closed daemon.
mkdir -p /run/clamav
chown clamav:clamav /var/lib/clamav
freshclam --foreground --stdout --user=clamav --config-file=/etc/clamav/freshclam.conf
exec /init
