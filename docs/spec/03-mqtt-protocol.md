# hydro-core — MQTT Protocol (v1)

> Status: DRAFT v0.2. This is **the contract** between firmware and server. Schemas live in `packages/protocol` (Zod → JSON Schema). Firmware fixtures are checked against them in CI.

## 1. Conventions

- Prefix `hydrocore/`. Node ID `hc-<role>-<mac6>`.
- JSON payloads. `ts` = Unix seconds (omitted if the node has no valid time; the server stamps on receipt).
- Units: °C, % RH, kPa, pH, mS/cm, ppm, W, Wh, L, ml, L/min.
- `meta.v` = protocol version. **Rule:** the server must accept unknown fields, entity kinds and classes, and render them generically. That's what makes new hardware plug-and-play.
- Mosquitto: a credential per node plus a **static** ACL. A node **writes** only `hydrocore/<its id>/#`. It **reads** its own `set`, `cmd` and `config` topics, plus **every** node's `hydrocore/+/e/+/state`, `hydrocore/+/safety`, `hydrocore/+/status` and `hydrocore/+/job/+` (for interlock checks, node-liveness checks and WS-BUS-06). Reading state is harmless on a single-user LAN, and a static file can't follow runtime bindings. No node can write to another node's topics. The **server** has its own credential: it writes every node's `e/+/set`, `cmd` and `config/desired`, and clears retained `job/+` messages when a device is retired. It reads `hydrocore/#`.

## 2. Topics

| Topic | Dir | Ret. | QoS | Purpose |
|---|---|---|---|---|
| `hydrocore/<id>/status` | node → | ✔ | 1 | `online` / `offline` (LWT) |
| `hydrocore/<id>/meta` | node → | ✔ | 1 | Self-description (**discovery**) |
| `hydrocore/<id>/e/<entity>/state` | node → | ✔ | 0 | Latest value |
| `hydrocore/<id>/e/<entity>/set` | → node | ✘ | 1 | Actuator command |
| `hydrocore/<id>/safety` | node → | ✔ | 1 | Safety engine state + bus state |
| `hydrocore/<id>/event` | node → | ✘ | 1 | Discrete events |
| `hydrocore/<id>/job/<mover>` | node → | ✔ | 1 | Latest job of that water mover: lifecycle + progress |
| `hydrocore/<id>/config/desired` | server → | ✔ | 1 | Desired runtime config |
| `hydrocore/<id>/config/reported` | node → | ✔ | 1 | Applied runtime config |
| `hydrocore/<id>/cmd` | server → | ✘ | 1 | RPC request |
| `hydrocore/<id>/cmd/result` | node → | ✘ | 1 | RPC response |
| `hydrocore/server/status` | server → | ✔ | 1 | Server presence (informational) |

## 3. Payloads

### `meta`
```json
{
  "v": 1,
  "id": "hc-exch-a1b2c3",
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
`class` drives icons, default targets and 3D bindings.
`binding_role` suggests how the entity binds to the physical model (07 §1). `hint` (optional) suggests a container and site layout, e.g. `"hint": { "container": { "shape": "rect", "volume_l": 14 }, "layout": { "type": "grid", "rows": 2, "cols": 3 } }`. It is **only a default for the adoption wizard**; after adoption the server owns container and layout (07 §1a). An addon with tanks suggests them as `hint.tanks` instead, so `container` always means the growing container.

### `e/<entity>/state`
`{ "val": 6.12, "q": "ok", "ts": 1794650000 }`. For a switch or pump: add `"mode"` and `"until"`.

### `e/<entity>/set`
`{ "mode": "timed_override", "val": false, "minutes": 30 }`. Accepted only for `switch`/`dimmer`. **Pumps are commanded only through jobs.**

### `safety`
```json
{ "state": "TRIPPED", "since": 1794650000, "sources": ["leak_base"], "bus": "tripped", "bus_role": "member", "silenced_until": null }
```
`state` ∈ `ARMED | TRIPPED | SAFE_HOLD | TEST | MAINT | BUS_LOST`. In `MAINT`, the payload adds `"maintenance": [{ "scope": "leak_tray_2", "until": 1794651800, "by": "ui" }]`. A group scope (`all_t1`) is listed per tray, one entry each. `TRIPPED` takes precedence over `MAINT`: if another tray or the floor trips during maintenance, `state` is `TRIPPED` and the `maintenance` array stays present while any scope is active.

### `event`
`{ "type": "leak_detected", "entity": "leak_base", "ts": …, "data": {} }`
Types: `boot`, `leak_detected`, `leak_cleared`, `bus_tripped`, `bus_cleared`, `safety_ack`, `fault`, `fault_cleared`, `cap_reached`, `calibration_done`, `config_applied`, `config_rejected`, `caps_pending`, `sensor_tested`, `maintenance_on`, `maintenance_off`, `ota_start`, `ota_result`.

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
```json
{
  "rev": 12,
  "name": "Pepper bucket",
  "tz": "<POSIX TZ string>",
  "intervals": { "chem_s": 60 },
  "tds_factor": 0.5,
  "schedules": { "lg_main": { "on": "06:00", "hours": 16, "dim_pct": 60, "ramp_min": 15 } },
  "interlock_peers": [ { "node": "hc-unit-a1b2c3", "entities": ["level_critical", "ph"], "max_age_s": 180 } ],
  "caps": { "part_a": { "max_ml_dose": 20, "max_ml_24h": 60, "min_interval_s": 900 } },
  "run_level": "simulate",
  "quiet_hours": { "from": "22:00", "to": "07:00" }
}
```
The rack node's config also carries `rack_peers: ["hc-unit-…", …]`. `schedules` is keyed by light group (up to 4 on the rack node, 01 §3.1). The node validates, applies and persists, then echoes `reported` with the same `rev`, or emits `config_rejected` with reasons. Caps can be **lowered** by any accepted config. A config that **raises** a cap is held as pending: the node emits `caps_pending` and applies the raise only if its physical button is pressed within 60 s, otherwise `config_rejected` with `caps_not_confirmed` (WS-STP-02). The UI shows "press the button on the node now". `tz` comes from the server's Settings timezone, and `rack_peers` lists the node ids on its rack. Targets and alert rules stay server-side.

### `cmd` / `cmd/result`
`{ "req": "c0ffee01", "cmd": "calibrate_ph", "args": { "step": "capture", "buffer": 4.01 } }`
→ `{ "req": "c0ffee01", "ok": true, "data": { … } }`
Commands: `calibrate_ph`, `calibrate_ec`, `calibrate_channel` (doser ml/s), `job_start`, `job_cancel`, `job_approve`, `safety_ack` (`{ "scope": "latch" }` by default, or `{ "scope": "cap", "entity": "part_a" }` to clear a hit hard cap, WS-STP-02), `safety_silence`, `test_mode`, `maintenance` (`{ "scope": "leak_tray_2" | "all_t1", "minutes": 30 }`, `minutes: 0` = end now), `identify`, `reboot`, `ota` (v2).

## 4. Discovery & adoption

1. The server subscribes to `hydrocore/+/meta` and `hydrocore/+/status`.
2. An unknown id → a **pending device** in the UI.
3. Adoption wizard: name → rack → **bind entities** to a system, reservoir, rack or tank (preset defaults from `binding_role`) → position on the rack (used by the 3D plugin) → WS-VER-01b sensor-trigger checklist (WS-VER-01 must already be passed for a system at water-risk level `static` or `active`). Adoption of a node with a leak sensor or a water mover is blocked until a push channel has been test-sent (WS-ALR-05).
4. The server writes `config/desired` (retained). The node applies it and keeps it across reconnects.
5. When `meta` changes, the server diffs it. New entities show up as "unbound". History is never deleted.
