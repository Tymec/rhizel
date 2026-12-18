# Rhizel — MQTT Protocol (v1)

> Status: DRAFT v0.7 (v0.3 adds battery nodes; v0.4, M2: logins, status time, battery volts, entity names, config rev, pairing; v0.5, M5b: `intervals.chem_s`, `tds_factor`, `status_light` hex colours, `quiet_hours`, `set_attention` / `test_light` / `calibrate_moisture`, `calibration_sample` events; v0.6, M5c: `config/desired.rack_peers`, `safety.test_entity` / `safety.test_until`, typed `safety_ack` / `safety_silence` / `maintenance` / per-sensor `test_mode` commands, `sensor_tested` / `maintenance_on` / `maintenance_off` events; v0.7, MG: `button_press` event, `level_pot` float, `set_attention` on every battery wake; MQ adds §6, external devices' own topics and logins, with no change to node messages). This is **the contract** between firmware and server. Schemas live in `packages/protocol` (Zod → JSON Schema, with fixtures); this repo's CI checks the fixtures against them, and firmware CI can check its own messages with `pnpm -F @rhizel/protocol validate`.

## 1. Conventions

- Prefix `rhizel/`. Node ID `rz-<role code>-<mac6>` (FW-BOOT-02), lowercase hex: `rz-[a-z]+-[0-9a-f]{6}`. Entity ids are `[a-z0-9_]{1,32}`, at most 64 per node.
- JSON payloads. `ts` = Unix seconds (omitted if the node has no valid time; the server stamps on receipt).
- Units: °C, % RH, kPa, pH, mS/cm, ppm, W, Wh, L, ml, L/min.
- `meta.v` = protocol version. **Rule:** the server must accept unknown fields, entity kinds and classes, and render them generically. That's what makes new hardware plug-and-play.
- Mosquitto: a credential per node plus **one fixed rule set for every node**, kept by the broker's dynamic security plugin as a role whose topics use `%u` (the login, which is the node id). The rules never follow runtime bindings. A node **writes** only its own `status`, `meta`, `e/+/state`, `safety`, `event`, `job/+`, `config/reported` and `cmd/result` under `rhizel/<its id>/`, so it can't write its own `set`, `cmd` or `config/desired` either. It **reads** its own `set`, `cmd` and `config` topics, plus **every** node's `rhizel/+/e/+/state`, `rhizel/+/safety`, `rhizel/+/status` and `rhizel/+/job/+` (for interlock checks, node-liveness checks and WS-BUS-06). Reading state is harmless on a single-user LAN, and a static file can't follow runtime bindings. No node can write to another node's topics. The **server** has its own credential: it writes every node's `e/+/set`, `cmd` and `config/desired`, and clears retained `job/+` messages when a device is retired. It reads `rhizel/#`. Topics outside `rhizel/` belong to external devices with their own logins (§6), which can never write under `rhizel/`.

- **Logins.** The MQTT user name is the node id (`rz-unit-a1b2c3`). The password is 8 characters, `XXXX-XXXX`, from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, sent as typed. The app makes it (pairing, a setup code) or `deploy/add-node.sh` does.

## 2. Topics

| Topic | Dir | Ret. | QoS | Purpose |
|---|---|---|---|---|
| `rhizel/<id>/status` | node → | ✔ | 1 | `online` / `offline` (LWT); battery nodes also `asleep` (below) |
| `rhizel/<id>/meta` | node → | ✔ | 1 | Self-description (**discovery**) |
| `rhizel/<id>/e/<entity>/state` | node → | ✔ | 0 | Latest value |
| `rhizel/<id>/e/<entity>/set` | → node | ✘ | 1 | Actuator command |
| `rhizel/<id>/safety` | node → | ✔ | 1 | Safety engine state + bus state |
| `rhizel/<id>/event` | node → | ✘ | 1 | Discrete events |
| `rhizel/<id>/job/<mover>` | node → | ✔ | 1 | Latest job of that water mover: lifecycle + progress |
| `rhizel/<id>/config/desired` | server → | ✔ | 1 | Desired runtime config |
| `rhizel/<id>/config/reported` | node → | ✔ | 1 | Applied runtime config |
| `rhizel/<id>/cmd` | server → | ✘ | 1 | RPC request |
| `rhizel/<id>/cmd/result` | node → | ✘ | 1 | RPC response |
| `rhizel/server/status` | server → | ✔ | 1 | Server presence (informational): plain `online` / `offline`, LWT `offline` |

## 3. Payloads

### `meta`
```json
{
  "v": 1,
  "id": "rz-exch-a1b2c3",
  "role": "exchanger",
  "profile": "exchanger-v1",
  "fw": "0.6.0+g1a2b3c",
  "hw": "esp32-wroom-32e",
  "entities": [
    { "id": "drain_pump",  "kind": "pump",          "class": "water_mover", "unit": "L",   "binding_role": "drains" },
    { "id": "fill_pump",   "kind": "pump",          "class": "water_mover", "unit": "L",   "binding_role": "fills" },
    { "id": "flow_fill",   "kind": "sensor",        "class": "flow",        "unit": "L/min" },
    { "id": "res_high",    "kind": "binary_sensor", "class": "water_level", "meaning": "true=above_mark", "binding_role": "level_high" },
    { "id": "clean_empty", "kind": "binary_sensor", "class": "tank_level",  "tank": "clean" },
    { "id": "dirty_full",  "kind": "binary_sensor", "class": "tank_level",  "tank": "dirty" },
    { "id": "leak_base",   "kind": "binary_sensor", "class": "leak" }
  ],
  "jobs": ["drain", "fill", "change", "top_up", "prime"],
  "capabilities": ["safety_bus", "run_levels", "ota_arduino"],
  "hint": { "tanks": { "type": "exchanger_base", "tanks_l": { "clean": 20, "dirty": 25 } } }
}
```
`kind` ∈ `sensor | binary_sensor | switch | dimmer | pump | dosing_channel | button`.
Battery nodes add `"power": "battery"` (mains nodes: `"usb"`, the default when omitted) and their current `"report_s"`, so the server knows the node sleeps and how long it may be quiet.
`class` drives icons, default targets and 3D bindings.
`binding_role` suggests how the entity binds to the physical model (07 §1). `hint` (optional) suggests a container and site layout, e.g. `"hint": { "container": { "shape": "rect", "volume_l": 14 }, "layout": { "type": "grid", "rows": 2, "cols": 3 } }`. It is **only a default for the adoption wizard**; after adoption the server owns container and layout (07 §1a). An addon with tanks suggests them as `hint.tanks` instead, so `container` always means the growing container.

### `status`
Plain `online` / `offline` (the LWT stays the plain `offline`), or the object form with a time: `{ "state": "online", "ts": 1794650000 }`. Before each sleep a battery node publishes, retained, `{ "state": "asleep", "ts": 1794650000, "next_wake": 1794660800 }`, where `ts` is when it went to sleep (its "last online"), and disconnects cleanly (no LWT). The server accepts both shapes.

### `e/<entity>/state`
`{ "val": 6.12, "q": "ok", "ts": 1794650000 }`. `q` is one of the quality flags in 02 §3. For a switch or pump: add `"mode"` and `"until"`. The server keeps a node's `ts` when it's believable: after 2024 (the node has a clock), at most 5 min ahead and within the 30 days raw values are kept; otherwise it uses the time the message arrived. A retained reading replayed by the broker keeps its own `ts`, and one without a usable `ts` is ignored. Messages are at most 64 KiB at the broker; the server refuses more than 16 KiB. The battery entity adds the cell voltage: `{ "val": 82, "volts": 3.91, "q": "ok", "ts": … }` (`class: battery`, `unit: %`; `volts` optional). A reading re-sent later (a battery node that couldn't connect) keeps its own `ts`; the server keeps one value per entity and time.

**Entity names** (the server binds these to a system when a node is attached; anything else is accepted and shown generically):

| Node | Entities (`kind` / `class` / unit) |
|---|---|
| Unit | `ph` (sensor / ph), `ec` (sensor / ec / mS/cm), `tds` (sensor / tds / ppm), `water_temp` (sensor / temperature / °C), `level_low`, `level_critical` (binary_sensor / water_level, `true` = water above the mark) |
| Pot | `air_temp` (sensor / temperature / °C), `air_rh` (sensor / humidity / %), `light` (sensor / illuminance / lux), `soil_moisture` (sensor / moisture / %), `soil_temp` (sensor / temperature / °C), `water_temp`, `battery` (sensor / battery / %), `level_pot` (binary_sensor / water_level; the pot's float, `true` while water is above the mark, on every pot type: its meaning comes from the pot type, 01 §2a) |

### `e/<entity>/set`
`{ "mode": "timed_override", "val": false, "minutes": 30 }`. Accepted only for `switch`/`dimmer`. **Pumps are commanded only through jobs.**

### `safety`
```json
{
  "state": "TRIPPED",
  "since": 1794650000,
  "sources": ["leak_base"],
  "bus": "tripped",
  "bus_role": "member",
  "silenced_until": null,
  "test_entity": null,
  "test_until": null
}
```
`state` ∈ `ARMED | TRIPPED | SAFE_HOLD | TEST | MAINT | BUS_LOST`. In `MAINT`, the payload adds `"maintenance": [{ "scope": "leak_tray_2", "until": 1794651800, "by": "ui" }]`. A group scope (`all_t1`) is listed per tray, one entry each. `TRIPPED` takes precedence over `MAINT` and `TEST`: if another tray or the floor trips during maintenance, `state` is `TRIPPED` and the `maintenance` array stays present while any scope is active. In `TEST`, `test_entity` names the single probe under test and `test_until` is its Unix-second auto-expiry (`FW-SAFE-05`, max 600 s).

### `event`
`{ "type": "leak_detected", "entity": "leak_base", "ts": …, "data": {} }`
Types: `boot`, `leak_detected`, `leak_cleared`, `bus_tripped`, `bus_cleared`, `safety_ack`, `fault`, `fault_cleared`, `cap_reached`, `calibration_sample`, `calibration_done`, `config_applied`, `config_rejected`, `caps_pending`, `sensor_tested`, `maintenance_on`, `maintenance_off`, `button_press`, `ota_start`, `ota_result`.
`calibration_sample` is emitted ~1 Hz while in calibration mode (`{ raw, val?, sigma, stable, stable_s?, temp_c? }`); the server streams it live over SSE without persisting it in `node_event`.
`sensor_tested` (`{ result: "ok" | "fault" }` with `entity`) is emitted when a probe under `TEST` mode triggers; `maintenance_on` (`{ scope, until, by?: "ui" | "button" }`) and `maintenance_off` (`{ scope, by?: "ui" | "timer", reason?: "ended" | "expired" | "wet_on_exit" }`) report maintenance lifecycle changes.
`button_press` (`{}`, with `ts`, no entity) is a short press of a battery node's button. The node publishes it **first** in its wake, before the states. If the connect fails, the node keeps it with its time and sends it at the next successful wake; the server tells repeats apart by `ts`. A press with no `ts`, or one that is not believable (before the node had a clock, ahead of the server, or older than the kept readings), is stamped with its arrival time instead, so a redelivery of it looks like a new press and only the 10-minute window (04) catches it. What the press does is the server's choice (04), not the node's.

### `job/<mover>`
One retained topic per water mover, carrying that mover's latest job.
```json
{ "job": "j-8f2c", "type": "dose", "state": "running", "run_level": "auto",
  "args": { "channel": "part_a", "line": 1, "ml": 12.0 },
  "progress": { "done": 4.8, "total": 12.0, "unit": "ml" },
  "reason": null, "ts": … }
```
Started with `cmd {"cmd":"job_start","args":{type,…}}`. Cancelled with `job_cancel`, approved (confirm level) with `job_approve`.

### `config/desired` → `config/reported`

What M2 sends: `rev`, `name` (when set), `tz` and, for battery nodes, `intervals.report_s`. M5b adds `intervals.chem_s` (`30`–`3600`, default `60`), `tds_factor` (`0.4`–`1.0`, default `0.5`), `quiet_hours` (`{ from, to }` or `null`), `status_light` (`{ enabled, colors: { ok, attention, warn, critical } }` with `#rrggbb` hex strings, `#000000` = off), and `attention_ack`. Every other field below comes with a later milestone (lights and the rack node with M3, water movers with the addons). The schema accepts unknown fields, so firmware must not require them yet.

```json
{
  "rev": 12,
  "name": "Pepper bucket",
  "tz": "<POSIX TZ string>",
  "intervals": { "chem_s": 60 },
  "tds_factor": 0.5,
  "schedules": { "lg_main": { "on": "06:00", "hours": 16, "dim_pct": 60, "ramp_min": 15 } },
  "interlock_peers": [ { "node": "rz-unit-a1b2c3", "entities": ["level_critical", "ph"], "max_age_s": 180 } ],
  "caps": { "part_a": { "max_ml_dose": 20, "max_ml_24h": 60, "min_interval_s": 900 } },
  "run_level": "simulate",
  "quiet_hours": { "from": "22:00", "to": "07:00" },
  "status_light": {
    "enabled": true,
    "colors": { "ok": "#000000", "attention": "#3b82f6", "warn": "#f59e0b", "critical": "#ef4444" }
  },
  "attention_ack": 1794650000
}
```
`rev` is the Unix time (seconds) of the change, so it only goes up, also after a restore or when a removed node is added again (two changes in one second: the last `rev` + 1). A node applies any `rev` other than the one it last applied and echoes it in `reported`; it needs no "newer than" check.
Battery nodes: `intervals.report_s` is the wake interval (60–86 400 s, default 10 800; FW-PWR-01), and `attention_ack` (set by the server when the matching care task is done) stays as "done in the app while I slept": it stops the status-light blink for every attention state that began before that time, until a later reading shows the condition again (FW-PWR-03). A battery node applies `config/desired` at its next wake, and only then echoes `reported`. `rev` stays for real config changes only; the status light is not one (see `set_attention` under `cmd`).
The rack node's config also carries `rack_peers: ["rz-unit-…", …]`. `schedules` is keyed by light group (up to 4 on the rack node, 01 §3.1). The node validates, applies and persists, then echoes `reported` with the same `rev`, or emits `config_rejected` with reasons. Caps can be **lowered** by any accepted config. A config that **raises** a cap is held as pending: the node emits `caps_pending` and applies the raise only if its physical button is pressed within 60 s, otherwise `config_rejected` with `caps_not_confirmed` (WS-STP-02). The UI shows "press the button on the node now". `tz` comes from the server's Settings timezone, and `rack_peers` lists the node ids on its rack. Targets and alert rules stay server-side.

### `cmd` / `cmd/result`
`{ "req": "c0ffee01", "cmd": "calibrate_ph", "args": { "step": "capture", "buffer": 4.01 } }`
→ `{ "req": "c0ffee01", "ok": true, "data": { … } }`
Commands: `identify` (`{ seconds?: 1..60 }`), `test_light` (`{ state?, color: "#rrggbb", seconds?: 1..30 }`), `set_attention` (`{ state: "ok"|"attention"|"warn"|"critical", color: "#rrggbb", since? }` — live LED state without bumping `config.rev`; the server also sends it to **every battery wake**: about 300 ms after the wake's last state or event it answers with `set_attention` carrying the current attention state, it first waits for the checks already queued for that wake, at most 1.2 s after the wake's last message, so a dry reading in the same wake already counts, and the node waits at most 2 s for it, then sleeps; if the server is down or slow, the node simply sleeps and the next wake gets the answer, FW-PWR-01), `calibrate_ph` / `calibrate_ec` / `calibrate_moisture` (`step: "start" | "capture" | "commit" | "cancel"`), `calibrate_channel` (doser ml/s), `job_start`, `job_cancel`, `job_approve`, `safety_ack` (`{ "scope": "latch" }` by default, or `{ "scope": "cap", "entity": "part_a" }` to clear a hit hard cap, WS-STP-02; never accepts a force flag), `safety_silence` (`{ "minutes"?: 1..15 }`, default 15, WS-ALR-02), `test_mode` (`{ "action": "start", "entity": "<id>", "timeout_s"?: 30..600 }` or `{ "action": "stop" }`, per-sensor so all other probes stay armed, WS-VER-02), `maintenance` (`{ "scope": "leak_tray_2" | "all_t1", "minutes": 0..240 }`, `minutes: 0` = end now; rejects floor sentinel with `floor_never_muted`), `reboot`, `ota` (v2).

## 4. Discovery & adoption

1. The server subscribes to `rhizel/+/meta` and `rhizel/+/status`.
2. An unknown id → a **pending node** in the UI.
3. Adoption wizard: name → rack → **bind entities** to a system, reservoir, rack or tank (preset defaults from `binding_role`) → position on the rack (used by the 3D plugin) → WS-VER-01b sensor-trigger checklist (WS-VER-01 must already be passed for a system at water-risk level `static` or `active`). Adoption of a node with a leak sensor or a water mover is blocked until a push channel has been test-sent (WS-ALR-05).
4. The server writes `config/desired` (retained). The node applies it and keeps it across reconnects.
5. When `meta` changes, the server diffs it. New entities show up as "unbound". History is never deleted.

A **battery node** is adopted while awake: on USB power or in setup mode (FW-PWR-02), so the wizard's sensor-trigger checklist sees each trigger live.

## 5. Pairing (setup mode)

In setup mode (first boot, FW-BOOT-01; a battery node's 3 s hold, FW-PWR-02) a node can be given its Wi-Fi and broker login three ways. All end with the node connecting with its login.

1. **Bluetooth, Improv Wi-Fi** ([improv-wifi.com/ble](https://www.improv-wifi.com/ble/)). The node advertises the standard Improv service (`00467768-6228-2272-4663-277478268000`, with the service data `4677`) under the local name `rhizel-<id>`. The app (Chrome on Android and desktop) reads **device info** (RPC `0x03`; the 4th string, device name, is the node id; the 2nd its firmware version), then sends **`0xE0` "Rhizel broker"**, then the standard **Wi-Fi settings** (RPC `0x01`). A node may start in *authorization required* (`0x01`): the app asks the grower to press the node's button and waits for *authorized* (`0x02`). **Device info must answer without authorization** (the app reads the node id first). Writes longer than one BLE packet (`0xE0` and Wi-Fi settings can be ~100 bytes) arrive as a long write: the RPC characteristic must accept up to 512 bytes.
   - `0xE0` data: five length-prefixed strings, `host`, `port` (decimal), `user` (the node id), `password`, `tz` (POSIX). The node stores them and answers with an RPC result for `0xE0` (no strings). It is a Rhizel command, outside the standard's `0x01`–`0x07`.
   - Packets follow the standard: `[command, data length, data…, checksum]`, the checksum being the sum of every byte before it, low byte only. Errors use the standard codes (`0x03` = couldn't join the Wi-Fi).
   - A node that gets Wi-Fi without `0xE0` asks for the broker in its setup page.
2. **USB serial, Improv over serial** ([improv-wifi.com/serial](https://www.improv-wifi.com/serial/)), 115 200 baud, for a node plugged into a computer: frames `"IMPROV"`, version `1`, type, length, data, checksum (the sum of every byte before it, low byte only); types `0x01` state, `0x02` error, `0x03` RPC command (`[command, length, data…]`, no inner checksum), `0x04` RPC result. The same commands as over Bluetooth (serial `0x02` asks for the current state).
3. **Setup code**, typed or scanned into the setup page's one "Setup code" field: `rz1:<host>:<port>:<password>`, e.g. `rz1:192.0.2.10:1883:K7QM-4XHT` (the user is the node's own id). The QR holds the same text. The page keeps its separate fields as an advanced option.

## 6. External devices (MQ)

Other makers' devices (Zigbee2MQTT, Tasmota, Shelly, ESPHome, a bridge from Home Assistant's broker) publish on the same broker under their **own** topics. Rhizel reads them; nothing in §1–§5 changes for nodes. [Design](../design/2026-12-18-mq-external-devices-design.md).

- **Topics.** A mapped topic is exact (no `+` or `#`), 1–200 bytes, doesn't start with `$` or `/`, and its first level is never `rhizel` in any letter case. The app refuses such a topic on every write path (app, assistant tools, restore) and ingest drops it again. `rhizel/` belongs to nodes and the server only.
- **Payloads.** Any JSON or plain text up to 16 KiB (bigger is refused before parsing). One value per reading, taken by a small path (`a.b[0]["switch:0"]`, at most 10 parts, own properties only). The server stamps the receive time; retained messages are shown when mapping but never stored as values.
- **The server** reads external topics on a second connection (client id `rhizel-server-<instance>-ext`, clean session, QoS 0), rate-limited per device and in total. Its role may subscribe to `#` (which never matches `$` topics); it publishes nothing outside `rhizel/`.
- **External logins.** One per publisher, made in the app: user `ext-<name>` (never `rz-…` or `rhizel-…`), a 24-character password shown once and not kept by Rhizel, and one role per login allowing publish and subscribe on `<prefix>/#` for its 1–4 prefixes and nothing else. A prefix is never `rhizel` and has no `+`, `#`, `%` or leading `$`/`/`. So an external login can't write or read under `rhizel/`, `$CONTROL` or another login's prefix. Marked with the instance that made them; the reconcile (at start, hourly and after a restore) resets their rules, deletes this instance's broker logins that have no row, and flags a login the broker lacks, or holds for another Rhizel (`held_elsewhere`), as needing a new password; a new password for a login another Rhizel holds is set only when the grower asks to take it over, and then that instance's role is taken off it, never deleted. Adding or changing a login's prefixes drops that login's open connections, so it reconnects under the new rules.
- **Topic browser.** To find a device's topic, the server may listen under a login's prefixes, or one prefix with the same rules, for up to 30 s on a short-lived connection of its own (`rhizel-server-<instance>-ext-browse`, server login, QoS 0) and list the topics heard with their newest message. One at a time, at most 200 topics per prefix, in memory only: it stores nothing and makes no device.
- **Never a safety input.** External values are stored apart from node samples and never reach interlocks, caps, bindings, node health or anything in 06. The one care input is a soil pot's `soil_moisture` (0–100 %): while fresh, it decides when the pot's watering is due at the plant's dry level, like a pot node's probe; stale, it decides nothing.
