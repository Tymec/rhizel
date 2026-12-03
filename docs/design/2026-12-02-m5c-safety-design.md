# Nodes in the app, part 3: safety page, rack bus and monthly sensor test (M5c)

> **Status:** Built (released in 0.5.0) · 2026-12-02 · Historical record: code and `docs/spec/` are the source of truth.
> Built and tested on simulated rack and bus-member nodes.

M5 ([roadmap](../spec/05-roadmap.md)) is split in three, all shipping together in **v0.5.0**:

- **M5a (built, merged PR #22):** charts, targets, alerts with notification categories, sensor-triggered care tasks,
  live updates.
- **M5b (built, merged PR #31):** protocol RPC (`cmd` / `cmd/result`) and expanded `config/desired`, the adoption wizard
  with per-entity bindings and optional WS-VER-01b trigger check, the calibration wizard (pH, EC, pot moisture), status
  lights with quiet hours.
- **M5c (this design):** Protocol v0.6 safety commands & `rack_peers`, `safety` ingest & rack-wide `safety-view`
  aggregation, leak-class 5-minute repeat alerting & maintenance-mode attribution, guided monthly sensor test
  (`WS-VER-02`), dedicated **Safety** page + system quick maintenance, simulated rack & bus-member nodes, and read-only
  MCP safety tools.

## Why

The hardware safety layer ([06-water-safety.md](../spec/06-water-safety.md)) is enforced locally on the rack node and
wired safety bus without depending on the server. The app still needs to close the loop for the grower:

1. **Visibility & fast response during a real leak.** See immediately which tray or floor sentinel tripped, whether the
   wired safety bus is consistent across nodes (`WS-BUS-03`), silence the 85 dB buzzer for 15 min (`WS-ALR-02`), and
   acknowledge latches once dry (`WS-BUS-07`) — backed by Urgent alerts repeating every 5 min (`WS-ALR-01`).
2. **Drip-free servicing (`WS-MNT-*`).** Start, extend (up to 4 h), and end timed maintenance mode on a single tray, all
   T1 trays (`all_t1`), or a single T2 containment — without ever muting the floor sentinel, and with trips during
   maintenance downgraded to warnings instead of critical buzzer alarms.
3. **Ongoing verification (`WS-VER-01`, `WS-VER-01b`, `WS-VER-02`).** A guided monthly probe test puts one sensor at a
   time into `TEST` mode (keeping all other probes armed), confirms each dip live over SSE, logs it to `safety_test`,
   and warns if any probe goes > 35 days untested. Commissioning checklists stay visible in one place.
4. **End-to-end simulation before M3 hardware.** A simulated rack node (`bus_role: "master"`) plus an optional simulated
   bus member (`bus_role: "member"`) exercise every safety state, bus trip, bus disagreement, per-node latch ack,
   maintenance expiry, and monthly probe test without waiting for physical boards.

**Goals**
- **Protocol v0.6 (`packages/protocol` + `03-mqtt-protocol.md`):** typed schemas and fixtures for `safety_ack`,
  `safety_silence`, `maintenance`, per-sensor `test_mode` (`start`/`stop`), `config/desired.rack_peers`, optional
  `safety.test_entity` / `safety.test_until`, and `sensor_tested` / `maintenance_on` / `maintenance_off` events.
- **Database migration (`0024_m5c_safety`):** `node.safety` / `node.safety_at`, `safety_test` table (in backup & export
  with restore test), expanded `alert` scopes (`rack`) and safety alert kinds.
- **Server `safety` module & rules:** `safety` topic ingest, rack-wide aggregation (`safety-view`), bus disagreement
  (`WS-BUS-03`), maintenance-mode trip attribution (`WS-ALR-01`), 5-minute leak-class repeat notifications, `WS-ALR-03/04`
  bus-master offline/dead-man checks, `WS-MNT-03` 5-minute expiry warning, `WS-MNT-07` maintenance care-log entries,
  `WS-VER-02` > 35-day `sensor_test_due` warnings, and `WS-DET-09` automatic pause of `check_trays` once a verified
  rack-node leak probe covers a system.
- **Web UI:** dedicated **Safety** page (desktop sidebar + pulsing phone header shield icon), non-dismissible `--danger`
  emergency banner on Today & Safety, quick maintenance control on covered System cards, guided **Monthly Probe Test**
  sheet, and **Maintenance Mode** sheet.
- **Developer simulator:** simulated `rack` node (bus master, tray/T2/floor leak probes, room climate) and `bus_member`
  node, plus dev-mode fault/dip triggers.
- **MCP parity (read-only):** `get_safety_status` and `list_safety_tests`; all safety-mutating commands stay app-only.

**Non-goals (M3, M6, M9 or later)**
- Physical rack-node hardware, smart-plug proxy (lights/air pump wattage `air_pump_not_running`), RJ11 dimming: M3.
- Water-mover jobs, flow verification (`flow_fault`), sump draw-down (`WS-DET-07`), hard-cap raising (`caps_pending`),
  continuous volume (`suspected_leak`): M7 / M8 / M9.
- 3D rack visualisation & flashing trays: M6 plugin (safety stays in the main app).
- ESP32 firmware implementation: written personally by the owner against this contract.

---

## 1. Firmware Contract (Protocol v0.6)

Backwards-compatible with v0.4/v0.5 nodes. No new MQTT topics are added.

### 1.1 `config/desired` Addition

| Field | Type | Applies to | Notes |
|---|---|---|---|
| `rack_peers` | `string[]` (node IDs) | Rack nodes (`role: "rack"` or bus master) | Sorted list of other non-removed nodes on the same `rack_id`. Used by the rack node (`FW-SAFE-10`, `WS-BUS-06`) to refuse OTA / planned reboots while any peer reports a `running` job. Republished automatically when rack membership changes. |

### 1.2 `rhizel/<id>/safety` Payload (Retained, QoS 1)

Extends the existing `SafetySchema` with optional `test_entity` and `test_until` so active test mode survives page
reloads and reconnects:

```json
{
  "state": "ARMED",
  "since": 1794650000,
  "sources": [],
  "bus": "ok",
  "bus_role": "master",
  "silenced_until": null,
  "test_entity": null,
  "test_until": null,
  "maintenance": [
    { "scope": "leak_tray_1", "until": 1794651800, "by": "ui" }
  ]
}
```

- `state` ∈ `"ARMED" | "TRIPPED" | "SAFE_HOLD" | "TEST" | "MAINT" | "BUS_LOST"`.
- `bus` ∈ `"ok" | "tripped"` (when node participates in the safety bus).
- `bus_role` ∈ `"master" | "member"`.
- `sources`: active or latched source entity IDs (e.g. `["leak_floor"]`, `["leak_tray_1"]`, `["bus"]` when the master
  latched a trip from a member, or `["self_check"]` / faulted entity ID in `SAFE_HOLD`).
- `TRIPPED` takes precedence over `MAINT` and `TEST`: `maintenance` stays present while any scope is active (`03 §3`).
- In `TEST`, `test_entity` names the single entity currently under test and `test_until` is its Unix-second auto-expiry
  (`FW-SAFE-05`, max 600 s).

### 1.3 `cmd` / `cmd/result` (RPC)

All commands use the M5b RPC envelope (`{ req, cmd, args }` → `{ req, ok, data?, error? }`).

1. **`safety_ack`** (`WS-BUS-07`, `WS-STP-02`, `FW-SAFE-04`)
   - `args`: `{ "scope"?: "latch" | "cap", "entity"?: string }` (default `scope: "latch"`).
   - Clears the node's own latch **only** while every local source on that node reads OK/dry (`WS-STP-07`: no force flag).
   - Errors: `"source_still_active"` (a local probe is still wet or faulted), `"not_latched"`.
   - `data`: `{ "state": "ARMED" | "TRIPPED" | "MAINT" }` (for a master re-powering a bus still held low by a latched
     member, the master clears its own latch and reports `bus: "tripped"` until the member is also acked).

2. **`safety_silence`** (`WS-ALR-02`, `FW-SAFE-01`)
   - `args`: `{ "minutes"?: number }` (int `1`–`15`, default `15`).
   - Silences the rack node's local buzzer for N minutes; re-arms automatically on expiry if still wet.
   - Errors: `"not_tripped"`, `"no_buzzer"`.
   - `data`: `{ "silenced_until": 1794650900 }`.

3. **`maintenance`** (`WS-MNT-01..05`, `FW-SAFE-06`)
   - `args`: `{ "scope": string, "minutes": number }` (`minutes` int `0`–`240`; `0` = end scope now).
   - `scope`: a T1 tray leak entity ID (e.g. `"leak_tray_1"`), `"all_t1"` (expands to every T1 tray probe on the rack
     node, each listed individually in `safety.maintenance`), or a single T2 containment probe (e.g. `"leak_t2_1"`, never
     included in `"all_t1"`).
   - **Floor sentinel is never mutable:** firmware rejects any floor-sentinel entity with `error: "floor_never_muted"`
     (and the server rejects it before publishing).
   - Extending sets a new deadline `now + minutes`, capped at 240 min (`4 h`) from now (`WS-MNT-03`).
   - On exit (`minutes: 0` or timer expiry), if the probe is still wet, the node enters normal latched `TRIPPED`
     (`WS-MNT-04`).
   - `data`: `{ "scope": string, "until": number | null }`.

4. **`test_mode`** (`WS-VER-02`, `FW-SAFE-05`)
   - Per-sensor scope (`02 §6`: *"the tested sensor reports but doesn't latch; everything else stays armed"*):
   - Start: `{ "action": "start", "entity": string, "timeout_s"?: number }` (`timeout_s` int `30`–`600`, default `600`).
     - Rejects if node is `TRIPPED` or `SAFE_HOLD` (`error: "safety_active"`) or entity is not a testable safety sensor
       (`error: "unknown_entity"`).
     - `data`: `{ "entity": string, "until": 1794650600 }`.
   - Stop: `{ "action": "stop" }` → exits `TEST` immediately, returns to `ARMED` (or `MAINT` if maintenance scopes are
     active). `data: {}`.
   - While in `TEST` for `entity`: dipping `entity` emits `event { type: "sensor_tested", entity, data: { result: "ok" } }`
     and publishes its `state` with `q: "test"`, without sounding the buzzer, tripping the bus, or latching. Every other
     probe on the node remains fully armed.

### 1.4 `event` Payloads

- **`sensor_tested`**: `{ "type": "sensor_tested", "entity": "leak_tray_1", "ts": …, "data": { "result": "ok" | "fault" } }`
- **`maintenance_on`**: `{ "type": "maintenance_on", "ts": …, "data": { "scope": "leak_tray_1", "until": …, "by": "ui" | "button" } }`
- **`maintenance_off`**: `{ "type": "maintenance_off", "ts": …, "data": { "scope": "leak_tray_1", "by": "ui" | "timer", "reason": "ended" | "expired" | "wet_on_exit" } }`

---

## 2. Database Schema (One Forward-Only Migration: `0024_m5c_safety`)

Safe on populated production databases (all new columns nullable; new table empty by default):

1. **`node` columns:**
   - `safety jsonb` (nullable; latest validated `Safety` payload from `rhizel/<id>/safety`).
   - `safety_at timestamptz` (nullable; timestamp when `safety` was last stored).
2. **New table `safety_test`** (`04 §3`, `WS-VER-02`):
   - `id uuid PK`
   - `node_id text NOT NULL REFERENCES node(id)`
   - `entity_id text NOT NULL`
   - `time timestamptz NOT NULL`
   - `result text NOT NULL` (`CHECK (result IN ('passed', 'failed'))`)
   - `note text`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - Index: `safety_test_node_entity_time_idx` on `(node_id, entity_id, time DESC)`.
   - **Backup & export:** add `safety_test` to `EXPORT_TABLES` (`server/src/export/service.ts`) and
     `server/src/backup/data.ts` (filtering out rows whose `node_id` is simulated), with a restore round-trip test.
3. **`alert` constraints:**
   - Expand `ALERT_SCOPES` to `["system", "reservoir", "node", "rack"]` and update `alert_scope_type_check`.
   - Expand `ALERT_KINDS` in `packages/shared` and `alert_kind_check` to add:
     `leak`, `floor_leak`, `bus_tripped`, `bus_disagreement`, `safe_hold`, `probe_fault`, `maintenance_expiring`,
     `sensor_test_due`, `rack_node_silent`.

---

## 3. Server Architecture & Behaviour

### 3.1 Safety Ingest & Live Stream (`server/src/ingest/handle.ts`)
- On `rhizel/<id>/safety`: persist `node.safety` and `node.safetyAt`, emit a live SSE event (`type: "safety"`) on
  `EventBus`, and trigger immediate safety-rule evaluation for that node and its rack.
- On `event`:
  - `sensor_tested` (or a live wet `state` reading for `safety.test_entity` while `safety.state === "TEST"`): emit live
    SSE `sensor_test_trigger` (`{ node_id, entity_id, result, t }`) so the guided Monthly Test sheet updates in < 2 s.
  - `maintenance_on` / `maintenance_off`: persist `node_event` and write a `maintenance` care log entry (`kind: "check"`,
    short structured note with scope + who started/ended it) on each system bound to that scope (`WS-MNT-07`), avoiding
    duplicates if the server route already logged it for UI-originated actions.

### 3.2 Safety-View & Alerting (`server/src/safety/`)

1. **Leak-class immediate & 5-minute repeat alerts (`WS-ALR-01`):**
   - Leak-class alerts (`leak`, `floor_leak`, `bus_tripped`, `bus_disagreement`, `safe_hold`, `probe_fault`,
     `rack_node_silent`, plus `node_offline` when `bus_role === "master"` or `role === "rack"`) open **immediately**
     with zero "out for" delay, ignore quiet hours, and repeat Urgent notifications every **5 min** until acknowledged
     (M5a sensor criticals keep their 30 min repeat).
2. **Maintenance-mode attribution (`WS-ALR-01`, `WS-MNT-02`):**
   - A probe is classified as a **floor sentinel** if `entity.id === "leak_floor"` or
     `entity.meta.binding_role === "floor_sentinel"` or its active binding has `role === "floor_sentinel"`. Floor
     sentinel wet always opens critical `floor_leak` regardless of maintenance mode.
   - If a rack node has active `sources` and **every** non-bus source is in its active `safety.maintenance` list (and
     none is a floor sentinel), the resulting `leak` alert is `warning` (not `critical`), and member nodes on that rack
     in `BUS_LOST` do **not** open critical `bus_tripped` alerts.
   - Any non-maintenance wet tray probe, addon leak (`leak_base`), or non-maintenance bus trip opens `critical` `leak` /
     `bus_tripped`.
3. **Bus disagreement (`WS-BUS-03`):**
   - Across all online nodes on a rack reporting `bus_role` (`master` or `member`), if at least one reports `bus: "ok"`
     and another reports `bus: "tripped"` for > 10 s (propagation grace), open critical `bus_disagreement` scoped to the
     rack.
4. **Dead-man & offline checks (`WS-ALR-03`, `WS-ALR-04`):**
   - `node_offline` for any bus master (`role === "rack"` or `bus_role === "master"`) opens at severity **`critical`**
     (5 min repeat); other nodes with leak/water-mover entities open at `warning` (existing 5 min rule).
   - If a bus master is still marked `online` (no LWT received) but `last_seen_at` is > 10 min old, open critical
     `rack_node_silent` (`WS-ALR-04`).
5. **Maintenance expiring (`WS-MNT-03`):**
   - 1-minute sweep checks each entry in `safety.maintenance`; when `0 < until - now <= 5 min`, opens `warning` alert
     `maintenance_expiring` (`metric = scope`), whose notification deep-links to `/safety?extend=<nodeId>:<scope>` and
     surfaces an "Extend 30 min" action. Closes automatically once extended past 5 min or ended.
6. **Monthly probe test overdue (`WS-VER-02`):**
   - Every non-gone leak entity (`class === "leak"`) on an attached node is checked in the 1-minute sweep. Baseline is
     the latest `passed` row in `safety_test` (or `node.created_at` / binding `valid_from` if never tested). When
     `now - baseline > 35 days`, opens `warning` alert `sensor_test_due` (`metric = entityId`). Closes immediately when
     a `passed` `safety_test` is recorded.
7. **Probe open-circuit / fault (`WS-DET-03`) & `SAFE_HOLD` (`FW-BOOT-05`):**
   - Any leak entity whose latest sample has `q === "fault"` opens critical `probe_fault` (`metric = entityId`).
   - Any attached node reporting `safety.state === "SAFE_HOLD"` opens critical `safe_hold`.
8. **`WS-DET-09` care-rule handoff (`server/src/care/rules.ts`):**
   - A `static` system's `check_trays` rule steps aside (paused, reason `"sensor_covered"`) while an online rack node has
     an open, **verified** (`binding.verified_at IS NOT NULL`) leak-probe binding targeting that system. If the rack
     node goes offline or the probe is unbound/unverified, `check_trays` resumes automatically.
9. **Status-light sync (`server/src/nodes/light.ts`):**
   - Active `TRIPPED`, `SAFE_HOLD`, `bus_disagreement`, or `probe_fault` pushes `critical` attention state to nodes on
     the affected rack; `MAINT` / `TEST` / `sensor_test_due` maps to `warn`.

### 3.3 HTTP API (`server/src/safety/routes.ts`)

| Method & Path | Purpose |
|---|---|
| `GET /api/safety` | Aggregated `SafetyOverview`: `push_ready`, `summary` (worst state, counts), `racks[]` (nodes, bus state, disagreement flag, trays/probes with live state & maintenance timers, floor sentinels), `unassigned_nodes[]`, `probes[]` (last test, due status, verified status), `commissioning` (systems needing `leak_test` / `t2_worksheet` + unverified sensor bindings), `recent_events[]`. |
| `GET /api/safety/tests` | List `safety_test` rows (`?node_id=&entity_id=&limit=`). |
| `POST /api/safety/nodes/:id/ack` | Send `safety_ack` RPC (`{ scope?: "latch" \| "cap", entity?: string }`). Activity logged. |
| `POST /api/safety/nodes/:id/silence` | Send `safety_silence` RPC (`{ minutes?: number }`, 1–15). Activity logged. |
| `POST /api/safety/nodes/:id/maintenance` | Send `maintenance` RPC (`{ scope, minutes }`, 0–240). Rejects floor sentinel (400). Activity + `WS-MNT-07` care log recorded. |
| `POST /api/safety/nodes/:id/test-mode` | Send `test_mode` RPC (`{ action: "start", entity, timeout_s? }` or `{ action: "stop" }`). Activity logged. |
| `POST /api/safety/tests` | Record a `safety_test` result (`{ node_id, entity_id, result: "passed" \| "failed", note? }`). Closes `sensor_test_due` if passed. Activity logged. |

### 3.4 Developer Simulator (`server/src/sim/`)

Expands `SIM_KINDS` to `["unit", "pot", "rack", "bus_member"]` (simulated nodes still fence strictly to test systems /
racks with test systems or unassigned test racks):

- **`rack` (`rz-rack-<hex>`):** `role: "rack"`, `capabilities: ["safety_bus", "buzzer", "maintenance"]`.
  - Entities: `leak_tray_1`, `leak_tray_2`, `leak_t2_1` (`binary_sensor`, `class: "leak"`), `leak_floor` (`binary_sensor`,
    `class: "leak"`, `binding_role: "floor_sentinel"`), `air_temp` (`°C`), `air_rh` (`%`).
  - Full safety state machine: `ARMED`, `TRIPPED` (latched + buzzer + 15 m silence), `MAINT` (per-tray or `all_t1`,
    rejects `leak_floor`, non-latching trip clearing 10 s after dry, wet-on-exit → `TRIPPED`), `TEST` (per-entity, 10 m
    auto-expiry, emits `sensor_tested` + `q: "test"` wet reading without latching), `SAFE_HOLD`.
- **`bus_member` (`rz-circ-<hex>`):** `role: "circulator"`, `capabilities: ["safety_bus"]`.
  - Entities: `leak_base` (`binary_sensor`, `class: "leak"`), `level_high` (`binary_sensor`, `class: "water_level"`).
  - Mirrors rack master's bus loop on the same `rack_id`: enters `BUS_LOST` when master trips (auto-clears 5 s after bus
    returns healthy, `WS-BUS-05`); when its own `leak_base` goes wet, latches `TRIPPED` and pulls the rack master's bus
    low so acking the master alone leaves `bus: "tripped"` until the member is also acked (`WS-BUS-07`).
- **Dev triggers (`/api/dev/sim/:id/safety` + UI dev helpers):** trigger probe wet/dry, probe fault (`q: "fault"`),
  `safe_hold`, `bus_disagree` (holds member `bus: "ok"` while master is `"tripped"` for `WS-BUS-03` testing), and local
  rack button double-press (`all_t1` 30 m maintenance, `WS-MNT-05`).

### 3.5 MCP Parity (Read-Only)

Per owner decision, safety reads ship in MCP while all safety-mutating commands stay app-only:

- **`get_safety_status`**: returns `SafetyOverview` summary (push-ready flag, rack states, bus status & any
  disagreement, active maintenance timers, probes due for monthly test, commissioning gaps).
- **`list_safety_tests`**: returns recent `safety_test` entries filtered by `node_id` / `entity_id` / `limit`.

---

## 4. Web UI

Follows [08-ui-style-guide.md](../spec/08-ui-style-guide.md) strictly: external `.section-h` headings, single `<Card>`
containers (zero nested cards), symmetric `16 px` content-card padding, `--danger` reserved strictly for active leaks /
bus trips / `SAFE_HOLD`, `--warn` for maintenance / overdue tests / missing push channel.

1. **Navigation:**
   - **Desktop (`≥ 900 px`):** `Safety` item in `SideNav` directly below `Alerts` with shield icon + status dot
     (pulsing `--danger` on `TRIPPED`/`SAFE_HOLD`/`bus_disagreement`, `--warn` on active `MAINT`/`TEST`, overdue test,
     or `!push_ready`).
   - **Phone (`< 900 px`):** `44 px` shield icon button in primary tab headers alongside Settings (and Bell on Today),
     with the same `--danger` pulse / `--warn` dot; bottom bar stays at 5 slots.
   - **Global emergency banner:** non-dismissible `--danger` banner at top of Today (and Safety) whenever any node is
     `TRIPPED`, `SAFE_HOLD`, or `bus_disagreement`, with `Silence buzzer` and `Open Safety` actions.
2. **Safety Page (`/safety`):**
   - Persistent `WS-ALR-05` warning banner whenever `!push_ready` (linking to Settings › Notifications).
   - **Desktop 2-column layout (`1.15fr / 0.85fr` above `1100 px`, stacked below):**
     - **Left:** Rack safety cards (overall state pill, bus nodes list with per-node `Ack latch` / `Silence` actions,
       trays & containment list with live dry/wet state + inline `Maintenance` button/countdown + `All T1 trays (30 m)`
       header action, and distinct `Floor sentinel · Never muted` lock row) + **Monthly probe tests** list with last
       tested dates (`.tabular`), status pills, and `Start monthly test` CTA.
     - **Right (`align-items: start`):** **Commissioning checklists** (`WS-VER-01` wet test / T2 worksheet + `WS-VER-01b`
       unverified bindings) + **Recent safety log** (`TimelineList`).
3. **Quick Maintenance on System Cards & Detail:**
   - Any system covered by a rack-node tray probe displays a compact `Maintenance` action/chip (showing active countdown
     when muted) opening `MaintenanceSheet` pre-scoped to that tray.
4. **Guided Monthly Sensor Test Sheet (`MonthlyTestSheet`):**
   - Multi-step sheet reusing M5b `.wizard-dots` / `.step-of` / pinned `.sheet-foot`.
   - Walks probe by probe: activates `test_mode { action: "start", entity }`, displays the live `10:00` countdown
     (`FW-SAFE-05`) and explicit *"Only this probe is muted — all other probes stay armed"* notice, confirms wet dip
     live over SSE, prompts to wipe dry, saves `safety_test`, and advances (with `Skip`, `Mark failed`, and a dev-mode
     `Simulate dip` button on simulated nodes). Always sends `test_mode { action: "stop" }` on close or finish.
5. **Maintenance Mode Sheet (`MaintenanceSheet`):**
   - Scope picker (`This tray`, `All T1 trays`, or a single T2 containment — floor sentinel never selectable) + duration
     chips (`15 m`, `30 m`, `1 h`, `2 h`, `4 h max`).
   - When active: live countdown, `+30 min` extend (disabled at 4 h cap), and `End maintenance` with dry-tray reminder
     (`WS-MNT-04`).
   - Deep link `/safety?extend=<nodeId>:<scope>` from the 5-minute `maintenance_expiring` notification opens this sheet
     directly on the expiring scope.

---

## 5. Verification Plan

- **Protocol tests (`packages/protocol`):** schema & fixture validation for v0.6 payloads (`safety` with test fields,
  `rack_peers`, `safety_ack`, `safety_silence`, `maintenance`, `test_mode`, `sensor_tested`, `maintenance_on/off`).
- **Server integration tests (`server/test/`):**
  - Safety ingest, bus disagreement (`WS-BUS-03`), maintenance attribution (`WS-ALR-01`, `WS-MNT-02`), wet-on-exit
    (`WS-MNT-04`), floor sentinel rejection (`WS-MNT-01`), 5-min repeat interval (`WS-ALR-01`), bus-master offline &
    10-min dead-man (`WS-ALR-03/04`), maintenance expiring 5-min warning (`WS-MNT-03`), `sensor_test_due` > 35 d
    (`WS-VER-02`), `WS-DET-09` `check_trays` pause/resume.
  - Simulated rack + bus_member end-to-end tests (per-node latch ack `WS-BUS-07`, `BUS_LOST` 5 s recovery `WS-BUS-05`,
    per-sensor `TEST` mode leaving other probes armed).
  - `safety_test` export & backup/restore round-trip test.
  - Activity log coverage test for all new write routes + MCP read tool tests.
- **Web tests (`web/`):** Safety page states (armed, maintenance, tripped, bus disagreement, `!push_ready`),
  `MaintenanceSheet`, `MonthlyTestSheet` live SSE trigger flow, navigation shield badge, System card maintenance chip.
- **UI/UX browser pass (`/ui-ux-review`):** `1440×900`, `920×900`, `390×844` across dark & light modes and palettes,
  0 overflows, 0 console errors.
