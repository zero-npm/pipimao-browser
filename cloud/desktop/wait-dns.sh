#!/bin/sh
set -eu
until nslookup -type=A "$PIPIMAO_PUBLIC_HOST" 223.5.5.5 2>/dev/null | awk -v ip="$PIPIMAO_SERVER_IP" '{ for(i=1;i<=NF;i++) if($i==ip) found=1 } END { exit !found }'; do
  echo "Waiting for DNS: $PIPIMAO_PUBLIC_HOST -> $PIPIMAO_SERVER_IP"
  sleep 60
done
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
