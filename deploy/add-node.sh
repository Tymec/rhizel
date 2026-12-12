#!/bin/sh
# Makes a broker login for a node from the shell (when the app can't): prints the password once.
# Usually the app does this (Settings › Extras › Sensor nodes, then Settings › Nodes › Add a node). Run from this folder: ./add-node.sh rz-unit-a1b2c3
set -eu
cd "$(dirname "$0")"
ID="${1:-}"
echo "$ID" | grep -Eq '^rz-[a-z]+-[0-9a-f]{6}$' || { echo "usage: $0 rz-<role>-<6 hex>, e.g. rz-unit-a1b2c3" >&2; exit 2; }
ADMIN=$(sed -n 's/^MQTT_ADMIN_PASSWORD=//p' .env | tr -d "'\"")
[ -n "$ADMIN" ] || { echo "MQTT_ADMIN_PASSWORD isn't set in .env" >&2; exit 1; }
# XXXX-XXXX without 0/O/1/I/L, like the app makes.
PW=$(LC_ALL=C tr -dc '23456789ABCDEFGHJKMNPQRSTUVWXYZ' </dev/urandom | head -c 8 | sed 's/^\(....\)/\1-/')
ctrl() { docker compose exec -T mosquitto mosquitto_ctrl -u rhizel-server -P "$ADMIN" dynsec "$@" 2>&1 | grep -v -i 'warning\|encryption\|^$' || true; }
OUT=$(ctrl createClient "$ID" -p "$PW")
[ -z "$OUT" ] || { echo "$OUT" >&2; exit 1; }
ctrl addClientRole "$ID" rhizel-node
echo "Login for $ID"
echo "  user:     $ID"
echo "  password: $PW"
echo "The app shows the node under Waiting once it connects."
