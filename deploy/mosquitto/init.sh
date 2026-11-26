#!/bin/sh
# First start: make the dynamic security file with the server's admin login (rhizel-server). The server adds the
# node and server roles itself when it connects, so this only ever runs once per broker volume.
set -eu
FILE=/mosquitto/data/dynamic-security.json
if [ ! -f "$FILE" ]; then
  : "${MQTT_ADMIN_PASSWORD:?set MQTT_ADMIN_PASSWORD in .env}"
  mosquitto_ctrl dynsec init "$FILE" rhizel-server "$MQTT_ADMIN_PASSWORD" >/dev/null
  chown -R mosquitto:mosquitto /mosquitto/data
fi
exec mosquitto -c /mosquitto/config/mosquitto.conf
