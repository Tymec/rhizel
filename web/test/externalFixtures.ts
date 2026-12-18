import type { ExtDeviceView, ExternalView, ExtLoginView } from "@rhizel/shared";

const T = "2026-12-18T10:00:00.000Z";
export const NOW = Date.parse("2026-12-18T10:02:00.000Z");

export const login: ExtLoginView = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Zigbee2MQTT",
  username: "ext-zigbee2mqtt",
  prefixes: ["zigbee2mqtt"],
  created_at: T,
  password_set_at: T,
  needs_password: false,
  held_elsewhere: false,
};

export const sensor: ExtDeviceView = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Windowsill sensor",
  aliases: [],
  topic: "zigbee2mqtt/Windowsill sensor",
  enabled: true,
  stale_after_s: 7200,
  on_words: ["on", "true", "1", "open"],
  off_words: ["off", "false", "0", "closed"],
  status: "fresh",
  last_at: new Date(Date.now() - 2 * 60_000).toISOString(),
  bad_count: 0,
  last_error: null,
  last_error_at: null,
  under_login: true,
  readings: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      path: "illuminance",
      metric: "lux",
      unit: "lx",
      target_type: "area",
      target_id: "44444444-4444-4444-8444-444444444444",
      target_name: "Windowsill",
      scale: 1,
      offset: 0,
      alert_min: null,
      alert_max: null,
      last_value: 1204,
      last_at: T,
      fresh: true,
    },
  ],
  created_at: T,
  updated_at: T,
};

export const external = (over: Partial<ExternalView> = {}): ExternalView => ({
  broker: { configured: true, connected: true, host: "broker.example", port: 1883 },
  devices: [sensor],
  logins: [login],
  ...over,
});
