#!/bin/sh
# Deletes a node's broker login (it's disconnected at once). Its history stays in the app.
set -eu
cd "$(dirname "$0")"
ID="${1:-}"
echo "$ID" | grep -Eq '^rz-[a-z]+-[0-9a-f]{6}$' || { echo "usage: $0 rz-<role>-<6 hex>" >&2; exit 2; }
ADMIN=$(sed -n 's/^MQTT_ADMIN_PASSWORD=//p' .env | tr -d "'\"")
[ -n "$ADMIN" ] || { echo "MQTT_ADMIN_PASSWORD isn't set in .env" >&2; exit 1; }
docker compose exec -T mosquitto mosquitto_ctrl -u rhizel-server -P "$ADMIN" dynsec deleteClient "$ID" 2>&1 \
  | grep -v -i 'warning\|encryption\|^$' || true
echo "Removed the login for $ID."
