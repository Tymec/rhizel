# Nodes in the app, part 2: adoption, calibration and status lights (M5b)

> **Status:** Approved · 2026-12-02 · milestone M5, second part (M5b) (ships in 0.5.0 with M5a and M5c) ·
> built and tested on simulated unit & pot nodes ·
> mockups: phone + PC boards for Adoption wizard, Node detail, Calibration wizard,
> Settings › Nodes status lights & defaults, and Pen-check mismatch.

M5 ([roadmap](../spec/05-roadmap.md)) is split in three:

- **M5a (built, merged PR #22):** charts, targets, alerts with notification categories, sensor-triggered care tasks,
  live updates.
- **M5b (this design):** protocol RPC (`cmd` / `cmd/result`) and expanded `config/desired`, the adoption wizard with
  per-entity bindings and optional WS-VER-01b trigger check, the calibration wizard (pH, EC, pot moisture) with
  calibration/probe/pen-check/config-sync alerts, and status lights with quiet hours.
- **M5c (next):** safety page, rack-node safety bus, maintenance mode, monthly guided sensor test (needs a simulated
  rack node).

## Why

M2 lets a node attach to one system with automatic bindings, and M5a turns its readings into charts, alerts and care
tasks. Three real-world gaps remain before everyday hardware use:

1. **Real setups need per-entity bindings and hands-on checks.** A node may expose sensors the grower wants bound to
   specific targets (or left unbound), new entities may appear after a firmware update (`meta` diff), and binary level
   sensors need a quick physical trigger check (`WS-VER-01b`) to prove they read through the container wall.
2. **Chemistry and moisture probes drift and start uncalibrated.** Growers need a guided, live-stability calibration
   wizard (`FW-CHEM-02/03/04`), a history of calibrations and probe slope, and automatic warnings when a probe is
   uncalibrated, overdue (> 21 d), degrading (slope < 85 %), or disagreeing with the handheld pen (`FW-CHEM-06`).
3. **Anyone walking past the rack should see when something needs attention — without blinding the room at night.**
   Every node has a status light (`01 §1`, `05 M5`) with server-mapped hex colours, quiet hours (global with per-node
   override), a test/locate command, and `attention_ack` for sleeping battery nodes.

**Goals**
- **Protocol v0.5 (`packages/protocol` + `03-mqtt-protocol.md`):** typed schemas and fixtures for `cmd`/`cmd/result`
  (`identify`, `test_light`, `set_attention`, `calibrate_ph`, `calibrate_ec`, `calibrate_moisture`), expanded
  `config/desired` (`intervals.chem_s`, `tds_factor`, `quiet_hours`, `status_light`, `attention_ack`), and
  `calibration_sample` / `calibration_done` / `config_applied` / `config_rejected` events.
- **Server RPC runner (`server/src/nodes/rpc.ts`):** correlates `cmd` ↔ `cmd/result` by `req`, 30 s timeout, cleans up
  pending promises on shutdown or broker drop.
- **Adoption wizard & per-entity bindings:** replaces M2's one-click attach with a 3-step guided sheet (Identify & place →
  Per-entity bindings → optional WS-VER-01b trigger check), plus an **Edit bindings** sheet anytime later and a badge
  for newly discovered entities after a `meta` change.
- **Calibration wizard & history:** guided live-stability flow for pH (2–3 point), EC (1–2 point) and pot soil moisture
  (dry/wet), persisted in a new `calibration` table (in backups & export), streaming live `calibration_sample` updates
  over the existing SSE bus (`GET /api/events`).
- **Status lights & quiet hours:** global palette (server maps state → `#rrggbb` hex) and quiet-hours window in Settings
  › Nodes, per-node enable/quiet override, `Test light` and `Identify` actions, automatic `set_attention` push on
  alert/task changes and reconnects (avoiding NVS flash churn on mains nodes), and `attention_ack` on battery nodes when
  care tasks close.
- **M5b alerts:** `uncalibrated`, `calibration_due` (pH > 21 d), `probe_slope_low` (< 85 %), `pen_mismatch` (on hand
  pH/EC log vs live node), `config_out_of_sync` (with next-wake grace for battery nodes), plus per-entity `stale_entity`
  interval scaling with `intervals.chem_s`.
- **Simulator & MCP parity:** simulated unit and pot nodes handle all M5b commands, stability simulation, config sync
  and calibration; matching MCP tools ship in the same branch (destructive/hardware-mutating tools follow elicitation
  rules).

**Non-goals (M5c, M6, MG or later)**
- Rack-node safety bus, leak probes, maintenance mode, `SAFE_HOLD`, Safety page, monthly sensor test (`WS-VER-02`): M5c.
- 3D rack coordinates (`node.scene_pos`, `scene_rot`): deferred to M6.
- Pot-node preset care logic ("water when dry", hydroculture rest days, "just watered" button): MG.
- ESP32 Arduino/ESP-IDF firmware code: written personally by the owner against the contract here.
- Water movers, hard caps (`caps_pending`), doser channel calibration (`calibrate_channel`), OTA: M9 / later.

---

## 1. Firmware Contract (Protocol v0.5)

Approved in brainstorming (2026-12-02). No new MQTT topics are added; all M2 (`v0.4`) nodes remain fully compatible.

### 1.1 `config/desired` (and echoed `config/reported`)

Static configuration persisted to NVS by the node. All new fields are optional; nodes ignore fields irrelevant to their
role.

```json
{
  "rev": 1794650000,
  "name": "Pepper bucket",
  "tz": "CET-1CEST,M3.5.0,M10.5.0/3",
  "intervals": {
    "report_s": 10800,
    "chem_s": 60
  },
  "tds_factor": 0.5,
  "quiet_hours": { "from": "22:00", "to": "07:00" },
  "status_light": {
    "enabled": true,
    "colors": {
      "ok": "#000000",
      "attention": "#3b82f6",
      "warn": "#f59e0b",
      "critical": "#ef4444"
    }
  },
  "attention_ack": 1794650500
}
```

| Field | Range / Type | Applies to | Notes |
|---|---|---|---|
| `intervals.chem_s` | int `30`–`3600` (default `60`) | Nodes with `ph` or `ec` entity | Chemistry cycle interval (02 §4). Also drives server `stale_entity` timeout (`max(180, 3 * chem_s)` s). |
| `intervals.report_s` | int `60`–`86400` (default `10800`) | Battery nodes (from M2) | Wake interval (`FW-PWR-01`). |
| `tds_factor` | number `0.4`–`1.0` (default `0.5`) | Nodes with `ec` or `tds` entity | Typical `0.5` (NaCl) or `0.7` (442). |
| `quiet_hours` | `{ from: "HH:MM", to: "HH:MM" } \| null` | All nodes | Server resolves global setting + per-node override and sends the effective window (`null` = off). |
| `status_light.enabled` | boolean (default `true`) | All nodes | Turns non-safety LED output on/off. Critical safety states (`TRIPPED`, `SAFE_HOLD`) always override and ignore quiet hours. |
| `status_light.colors` | `{ ok, attention, warn, critical }` (`#rrggbb`) | All nodes | Server maps each state to a `#rrggbb` hex string (`#000000` = off). Awake nodes can PWM; sleeping ULP nodes threshold R/G/B channels (`>= 0x40`). Easy to add colours/states later without firmware updates. |
| `attention_ack` | Unix seconds (int) | Battery nodes (`FW-PWR-03`) | Bumped by server when a matching care task on the node's system is completed in the app; stops the ULP blink for states that started before `attention_ack`. |

### 1.2 `cmd` / `cmd/result` (RPC)

Existing envelope: `{ "req": string, "cmd": string, "args"?: object }` → `{ "req": string, "ok": boolean, "data"?: object, "error"?: string }`.

1. **`identify`**
   - `args`: `{ "seconds"?: number }` (`1`–`60`, default `10`).
   - Distinct locate blink overriding quiet hours for N s, then reverts. `data: {}`.
2. **`test_light`**
   - `args`: `{ "state"?: "ok" | "attention" | "warn" | "critical", "color": "#rrggbb", "seconds"?: number }` (`1`–`30`, default `5`).
   - Server resolves and passes the exact `#rrggbb` `color` (plus `state` for logging/fallback). Displays for N s ignoring quiet hours, then reverts. `data: {}`.
3. **`set_attention`**
   - `args`: `{ "state": "ok" | "attention" | "warn" | "critical", "color": "#rrggbb", "since"?: number }`.
   - Sent to awake/mains nodes on alert/task state changes and on `status=online` (reconnect). Kept out of `config/desired` so changing alerts/tasks never bumps `config.rev` or causes NVS flash writes. Local safety states always take precedence; `quiet_hours` suppresses non-critical states (`ok`, `attention`, `warn`). `data: {}`.
4. **`calibrate_ph`** (`FW-CHEM-02`, `FW-CHEM-04`)
   - `{ "step": "start" }` → enters pH calibration mode (10 min auto-timeout), begins emitting `calibration_sample` ~1 Hz. `data: { "timeout_s": 600 }`.
   - `{ "step": "capture", "buffer": number }` (`1.0`–`14.0`, standard presets `4.01`, `6.86`, `7.00`, `9.18`, `10.01`) → waits up to 25 s for stability (σ below threshold for 10 s), stores point in RAM. `data: { "buffer": 4.01, "raw_mv": 175.2, "sigma_mv": 0.4, "temp_c": 22.1, "points_captured": [4.01] }`. Fails with `error: "unstable"` if stability is not reached.
   - `{ "step": "commit" }` → requires ≥ 2 captured points (else `error: "need_two_points"`). Computes slope & offset, persists to NVS, exits calibration mode, emits `calibration_done`. `data: { "slope_pct": 97.4, "offset_mv": -2.1, "points": [{ "ref": 4.01, "raw": 175.2, "temp_c": 22.1 }, ...], "ts": 1794650120 }`.
   - `{ "step": "cancel" }` → discards RAM points, exits calibration mode, leaves existing NVS calibration untouched. `data: {}`.
5. **`calibrate_ec`** (`FW-CHEM-03`, `FW-CHEM-04`)
   - Same 4 steps; `capture` takes `{ "step": "capture", "standard_ms": number }` (`0.05`–`50`, presets `1.413`, `2.764`, `12.88`).
   - `commit` requires ≥ 1 captured point (1-point K or optional 2-point). `data: { "k_factor": 1.02, "points": [{ "ref": 1.413, "raw": 842.5, "temp_c": 22.1 }], "ts": 1794650200 }`.
6. **`calibrate_moisture`** (`01 §2a`, pot nodes on USB power or in setup mode)
   - Same 4 steps; `capture` takes `{ "step": "capture", "point": "dry" | "wet" }`.
   - `capture` `data: { "point": "dry", "raw": 2840, "sigma": 3.2, "points_captured": ["dry"] }`.
   - `commit` requires both `dry` and `wet` (else `error: "need_dry_and_wet"`). `data: { "dry_raw": 2840, "wet_raw": 1190, "points": [{ "ref": "dry", "raw": 2840 }, { "ref": "wet", "raw": 1190 }], "ts": 1794650300 }`.

### 1.3 `event` Payloads

- **`calibration_sample`** (~1 Hz during active calibration; **not** stored in `node_event` DB table — forwarded directly to the in-process event bus and SSE stream so it doesn't bloat Postgres):
  ```json
  { "type": "calibration_sample", "entity": "ph", "ts": 1794650105,
    "data": { "raw": 175.4, "val": 4.03, "sigma": 0.6, "stable": true, "stable_s": 10, "temp_c": 22.1 } }
  ```
- **`calibration_done`** (persisted in both `node_event` and `calibration`):
  ```json
  { "type": "calibration_done", "entity": "ph", "ts": 1794650120,
    "data": { "slope_pct": 97.4, "offset_mv": -2.1, "points": [...] } }
  ```
- **`config_applied`** / **`config_rejected`**: `{ "type": "config_rejected", "ts": ..., "data": { "rev": 1794650000, "reasons": ["intervals.chem_s: out_of_range"] } }`.

---

## 2. Database Schema (One Forward-Only Migration)

All changes live in a single forward-only Drizzle migration, safe on populated prod DBs:

1. **`node` columns:**
   - `rack_id uuid REFERENCES rack(id) ON DELETE SET NULL` (already planned in `04 §3`).
   - `chem_s integer` (nullable; null = default 60 s; check `chem_s IS NULL OR chem_s BETWEEN 30 AND 3600`).
   - `tds_factor real` (nullable; null = follow global setting, default 0.5; check `tds_factor IS NULL OR (tds_factor >= 0.4 AND tds_factor <= 1.0)`).
   - `light_config jsonb` (nullable; `{ enabled?: boolean; quiet_mode?: "inherit" | "off" | "custom"; quiet_from?: string; quiet_to?: string }`).
2. **`binding` columns & check:**
   - `verified_at timestamptz` (nullable; set when WS-VER-01b trigger check succeeds for that binding).
   - Expand `binding_target_type_check` to `('reservoir', 'system', 'rack')` (so rack-level sensors like `room_climate` can bind to a rack).
3. **`commissioning.device_id` → `node_id`:**
   - Rename `device_id` to `node_id`, change type from `uuid` to `text`, add FK `REFERENCES node(id)` (safe on prod: `device_id` was always null before M5b; migration casts `device_id::text`). Update `commissioning_one_owner_check`.
   - Ensure `COMMISSIONING_KINDS` includes `"sensor_checklist"` (already in `06 WS-VER-01b`).
4. **New table `calibration`:**
   - `id uuid PK`, `node_id text NOT NULL REFERENCES node(id)`, `entity_id text NOT NULL`, `time timestamptz NOT NULL`, `points jsonb NOT NULL`, `slope_pct real`, `offset_mv real`, `k_factor real`, `created_at timestamptz NOT NULL DEFAULT now()`.
   - Index on `(node_id, entity_id, time DESC)`.
   - **Backup & export:** add `calibration` to `EXPORT_TABLES` (`server/src/export/service.ts`) and `server/src/backup/data.ts` (filtering out rows whose `node_id` is simulated), with a restore round-trip test.
5. **`alert` kind check:**
   - Expand `ALERT_KINDS` in `packages/shared` + DB check constraint to add: `uncalibrated`, `calibration_due`, `probe_slope_low`, `pen_mismatch`, `config_out_of_sync`.
6. **Global settings (`setting` table keys, no schema change):**
   - `status_light_quiet`: `{ enabled: boolean; from: string; to: string }` (default `{ enabled: true, from: "22:00", to: "07:00" }`).
   - `status_light_colors`: `{ ok: string; attention: string; warn: string; critical: string }` (defaults: `ok: "#000000"`, `attention: "#3b82f6"`, `warn: "#f59e0b"`, `critical: "#ef4444"`).
   - `tds_factor`: number (default `0.5`).
   - Changing any of these triggers `republishAll` so all active nodes receive the updated `config/desired`.

---

## 3. Server Architecture & Behaviour

### 3.1 RPC Runner (`server/src/nodes/rpc.ts`)
- `sendCommand(rt, nodeId, cmd, args, { timeoutMs = 30_000 })`: generates a short unique `req` (8 hex chars), registers an in-memory pending entry, publishes `{ req, cmd, args }` on `rhizel/<id>/cmd` (QoS 1, non-retained), and resolves when `rhizel/<id>/cmd/result` arrives with matching `req`.
- Fails cleanly with typed errors (`node_offline`, `broker_disconnected`, `timeout`, or the node's `error` code).
- Battery nodes: if `conn === "asleep"` (not currently `online`), `sendCommand` fails immediately with a clear `node_asleep` message ("Wake the node — hold its button 3 s or plug in USB").

### 3.2 Adoption & Per-Entity Bindings (`server/src/nodes/adopt.ts`)
- Replaces M2's simple `attach` (the old `/attach` endpoint stays as a thin alias or delegates to the new binding service so existing tests/clients don't break).
- **Endpoint `POST /api/nodes/:id/adopt`** (and **`PUT /api/nodes/:id/bindings`** for editing bindings later):
  - Accepts: `name?`, `rack_id?`, `bindings: Array<{ entity_id, target_type: "system" | "reservoir" | "rack", target_id, role }>`.
  - Validates:
    - Simulated node ↔ test system fence (M2 rule preserved).
    - **WS-ALR-05 gate:** if any entity being bound is risky (`isRiskyEntity`: `leak`, `pump`, `water_mover`), requires `push_ready` (at least one destination receiving Urgent with `ok_at != null`), returning 409 with a clear explanation otherwise.
    - Every `target_id` exists; no duplicate open binding for `(target_type, target_id, role)` from another entity (or replaces the previous binding cleanly by closing its `valid_to = now`, preserving history).
  - Closes removed bindings (`valid_to = now`), inserts new bindings (`valid_from = now`), sets `node.status = "attached"` (or keeps `"waiting"` if 0 bindings? No: adopting with explicit bindings marks `"attached"`, even if some entities are intentionally unbound; detaching closes all bindings and returns to `"waiting"`).
  - Publishes updated `config/desired` (name, tz, intervals, quiet_hours, status_light) and writes an activity entry.
- **Meta diff awareness:** when a node's `meta` gains a new entity after adoption, `entity.first_seen_at > node.adopted_at` (or simply any non-gone entity with no open binding while `node.status === "attached"`) flags `has_unbound: true` in `NodeView` so the UI highlights "1 new sensor — bind it".
- **WS-VER-01b Trigger Check:**
  - `POST /api/nodes/:id/verify-bindings`: takes `{ entities: string[] }` (the binary entities whose state flipped during the check), sets `binding.verified_at = now` for those open bindings, and writes a `commissioning` row (`node_id`, `kind: "sensor_checklist"`, `passed_at: now`, `data: { entities }`) + activity log entry.
  - Live detection: the wizard subscribes to the existing SSE stream (`GET /api/events`) and watches `sample` events for the node's binary entities. As soon as an entity emits a different boolean state (e.g. `true → false` or `false → true`), the UI marks it triggered and enables Save (or auto-saves on Finish). For simulated nodes, a helper button **"Simulate trigger"** (visible only when `node.simulated` is true) lets the grower test the flow without hardware!

### 3.3 Calibration & Pen-Check (`server/src/nodes/calibration.ts`)
- **Routes:**
  - `POST /api/nodes/:id/calibrate`: `{ entity_id, step: "start" | "capture" | "commit" | "cancel", buffer?, standard_ms?, point? }` → validates entity kind (`ph`, `ec`, `soil_moisture`), forwards via `sendCommand`, and on `commit` inserts a `calibration` row, closes any open `uncalibrated` / `calibration_due` / `pen_mismatch` alerts for that entity, evaluates `probe_slope_low` (< 85 % for pH), logs activity + a `calibrate` `maintenance` entry on the bound system (so the 21-day `calibrate` care rule resets automatically!), and returns the saved calibration record.
  - `GET /api/nodes/:id/calibrations`: lists calibration history per entity (latest first).
- **Live SSE streaming:** when ingest receives `event` `type: "calibration_sample"`, it emits a `calibration_sample` event on the in-process event bus → pushed over `GET /api/events` to open clients (not written to DB).
- **Pen-check (`FW-CHEM-06`):**
  - Inside `care/readings.ts` (when a hand `ph` or `ec` reading is logged on a system/reservoir): check if there is an online bound node entity for that metric with a fresh (`< max(180, 3 * chem_s)` s) `q = "ok"` sample.
  - Tolerance: **`|hand - node| > 0.3` for pH**; **`|hand - node| > max(0.2, 0.15 * hand)` for EC (mS/cm)**.
  - If exceeded: open (or update) a `pen_mismatch` warning alert on the node/entity (category: Warnings; value = node reading, limit = hand reading), and return a non-blocking `pen_mismatch` hint in the reading API response so the UI can show "Your pen and node disagree (6.1 vs 6.6) — consider recalibrating".
  - If within tolerance: automatically close any open `pen_mismatch` alert for that entity!
  - Node readings are **never** silently offset or rewritten.

### 3.4 Status Light Sync & Attention Computation (`server/src/nodes/light.ts`)
- **Attention state precedence for a node** (computed from open alerts & open due/overdue sensor tasks on the node and any system/reservoir its open bindings serve):
  1. `critical` — any open `critical` alert on the node or its bound system/reservoir.
  2. `warn` — any open `warning` alert on the node or its bound system/reservoir.
  3. `attention` — any open due/overdue care task on its bound system (sensor-triggered or interval due today/overdue).
  4. `ok` — none of the above.
- **Mains / awake nodes:** whenever an alert opens/changes/closes, a task opens/closes, or a node reports `status=online`, the server computes the node's attention state; if it changed since last sent (tracked in memory per node) or the node just came online, it sends `cmd: "set_attention"` with `{ state, color: colors[state], since }`.
- **Battery nodes (`FW-PWR-03`):** when a care task on a system served by a battery node is marked done, the server bumps `attention_ack` in `config/desired` (retained, applied at next wake).
- **Routes:**
  - `POST /api/nodes/:id/identify` → sends `cmd: "identify"`.
  - `POST /api/nodes/:id/test-light` → `{ state, seconds? }`, resolves hex from global `status_light_colors` and sends `cmd: "test_light"`.
  - `PATCH /api/nodes/:id` → extended to accept `name`, `rack_id`, `chem_s`, `tds_factor`, `light_config` (republishes `config/desired`).
  - `PATCH /api/settings` → extended to accept `status_light_quiet`, `status_light_colors`, `tds_factor` (triggers `republishAll`).

### 3.5 M5b Alerts (`server/src/rules/check.ts` & `sweep.ts`)

| Alert kind | Scope | Metric | Severity | Category | Opens when | Closes when |
|---|---|---|---|---|---|---|
| `uncalibrated` | `node` | `ph` / `ec` / `soil_moisture` | `warning` | Node health | A bound entity publishes `q = "uncalibrated"` | It publishes `q = "ok"` or a calibration commits |
| `calibration_due` | `node` | `ph` | `warning` | Node health | Bound `ph` entity has no calibration in the last 21 days (only after node is attached & has ≥ 1 `ok` sample or prior calibration, so fresh uncalibrated probes don't double-alert) | `ph` calibration commits |
| `probe_slope_low` | `node` | `ph` | `warning` | Node health | Latest `ph` calibration has `slope_pct < 85` | Next `ph` calibration has `slope_pct >= 85` |
| `pen_mismatch` | `node` | `ph` / `ec` | `warning` | Warnings | Hand reading disagrees with fresh `q=ok` bound node reading (> ±0.3 pH or > max(0.2, 15%) EC) | Calibration commits or a subsequent hand reading agrees |
| `config_out_of_sync` | `node` | — | `warning` | Node health | `config.rejected` is non-empty, OR `reported_rev !== rev` for > 2 min on an online mains node, OR on a battery node after a wake has occurred past `desired_at` without matching `reported_rev` | `reported_rev === rev` and `rejected` is null |

- **Per-entity `stale_entity` fix (from M5a backlog):** on a mains node, `ph`, `ec` and `tds` use `max(180_000, 3 * (node.chemS ?? 60) * 1000)` ms instead of the fixed 3 min, so raising `chem_s` to e.g. 5 min never causes false `stale_entity` alerts.

### 3.6 Simulator Upgrades (`server/src/sim/`)
- Simulated unit & pot nodes subscribe to `cmd` and `config/desired`:
  - `identify` and `test_light`: log simulated light action and reply `ok: true`.
  - `set_attention`: update simulated LED state (visible in `NodeView` or simulator state) and reply `ok: true`.
  - `calibrate_ph`, `calibrate_ec`, `calibrate_moisture`: run a realistic 1 Hz `calibration_sample` stream that converges from noisy (`σ > threshold`) to stable over ~4 s (fast enough for interactive testing and automated tests), accept `capture` once stable, compute slope/offset/K on `commit`, emit `calibration_done`, and flip `q` from `uncalibrated` → `ok` (with a dev fault trigger to simulate an unstable or low-slope probe).
  - `config/desired`: validate `chem_s` (30–3600) and `tds_factor` (0.4–1.0), echo `config/reported` + `config_applied` (or `config_rejected` on out-of-range), and apply the new `chem_s` cadence.
  - Dev-only helper route `POST /api/dev/sim/:id/trigger` (or session route for simulated nodes) toggles a simulated binary level entity for 3 s so the WS-VER-01b trigger check can be tested interactively in the wizard.

### 3.7 MCP Parity (`server/src/mcp/tools/`)
Per standing rule (`04 §2`):
- **Read tools:** extend `get_node` / `list_nodes` with bindings (incl. `verified_at`), latest calibration per entity (slope, time), status-light config, and pending/sync state; add `list_calibrations(node_id)`.
- **Write tools:**
  - `identify_node(node_id, seconds?)` — safe, non-destructive.
  - `test_node_light(node_id, state, seconds?)` — safe, non-destructive.
  - `update_node_bindings(node_id, bindings, name?, rack_id?)` — mutates node attachment/bindings (elicitation confirmation if detaching or overwriting existing bindings).
  - `update_node_config(node_id, chem_s?, tds_factor?, light_enabled?, quiet_mode?, quiet_from?, quiet_to?)` — updates per-node config.
- **App-only (per `04 §2`):** global Settings (global quiet hours, global colour palette, global TDS factor) and interactive calibration wizard steps (requires physically dipping probes in buffer solutions).

---

## 4. Web UI & UX (Following `08-ui-style-guide.md`)

All new UI reuses existing kit primitives (`.wizard-steps`, `.wizard-dots`, `.step-of`, `.kit-card`, `.kit-row`, `.notify-when`, `TimeField`, `Switch`, `AlertBanners`, `Sheet` with pinned `.sheet-foot`), keeps zero nested cards, fits `1440×900` dialogs without vertical scrolling, and preserves dark + light contrast across all 5 palettes.

1. **Adoption Wizard (`AdoptSheet.tsx`)** — launched from a waiting node's **Set up** button (replacing `AttachSheet`):
   - **Step 1 — Identify & place:** Node summary + **Blink light** (`identify`) button to locate the physical box, Name input (`required`), optional Rack selector (for rack-mounted units).
   - **Step 2 — Bind sensors:** Quick-pick **System** dropdown that auto-fills every known entity's binding (using `binding_role` / `bindableTarget`), followed by per-entity rows where any entity can be re-targeted (System / Reservoir / Rack) or set to **Leave unbound**. Risky entities show the WS-ALR-05 push-channel check inline if needed.
   - **Step 3 — Trigger check (optional, skipped automatically if node has no bound binary level/leak sensors):** Lists each bound binary sensor with live status (`Waiting…` → green `Triggered ✓` as soon as SSE sees a state flip). Simulated nodes include a **Simulate trigger** button. Footer has **Skip for now** (secondary) and **Finish** (primary).
2. **Edit Bindings Sheet (`BindingsSheet.tsx`)** — accessible from Node detail anytime (and highlighted with a notice when a `meta` diff discovers unbound entities).
3. **Node Detail (`Node.tsx`)** — upgraded cleanly inside the existing `.node-split` / `.page-narrow` shell:
   - Header gets compact **Blink** (`identify`) button (`.button-outline`) on desktop (and in the actions card on phone).
   - **Status card** gains a live status-light indicator pill (colour dot + state label, e.g. `Light: Ready (off)` or `Light: Warning · Quiet until 07:00`) and config-sync status (`Synced` / `Applies at next wake` / `Out of sync`).
   - **Sensors card:** each entity row shows live value, bound target name, `Unverified` badge on unverified binary sensors (clicking opens the trigger check), and for `ph` / `ec` / `soil_moisture` shows calibration age & slope (`Calibrated 12 d ago · 97%` or `Uncalibrated`) with a compact **Calibrate** action.
   - **Node settings card** (external `.section-h` + single `<Card>`): Wake interval (battery) or Chemistry interval chips (`30 s · 1 min · 2 min · 5 min`) + TDS factor (`0.5 · 0.7`, unit), and Status light (`Enabled` switch, Quiet hours: `Global (22:00–07:00)` / `Custom` / `Off`, and **Test light** row).
   - **Calibrations disclosure** (collapsed card-framed disclosure if history exists): past calibrations with date, points and slope %.
4. **Calibration Wizard (`CalibrateSheet.tsx`)** — launched from a calibratable entity on Node detail or from a `pen_mismatch` / `calibration_due` / `uncalibrated` alert banner:
   - **Start** → connects to node (`step: "start"`).
   - **Point capture (pH 2–3 pts, EC 1–2 pts, Moisture dry/wet):** buffer/standard chip picker (`4.01` · `6.86` · `7.00` · `9.18`), large `.tabular` live reading (`pH 4.02 · 175.4 mV`), stability bar (`Stabilising 6/10 s` → `Stable · σ 0.4 mV`), **Capture point** button (enabled once connected; shows waiting state until node confirms stability). Captured points appear as checkmarked pills.
   - **Review & save:** shows computed slope % (with `--warn` notice if < 85 %), offset / K factor, and **Save to node** (`commit`) / **Cancel** (`cancel` on close/Escape).
5. **Settings › Nodes (`settings/Nodes.tsx`)** — adds a **Status lights & defaults** section (under external `.section-h` + `<Card>`) below the node list:
   - **Quiet hours** switch + `From` / `To` `TimeField` (reusing `.notify-when` / `.notify-line` split-card layout on phone), plus a one-line note that critical safety alerts ignore quiet hours.
   - **State colours:** 4 clean rows (`OK`, `Attention`, `Warning`, `Critical`), each showing the current colour dot + preset swatch picker (`Off`, `Green`, `Blue`, `Amber`, `Red`, `Cyan`, `Purple`, `White` + custom hex input) stored and sent as `#rrggbb`.
   - **Default TDS factor:** `0.5` / `0.7` segmented control.
6. **Pen-check mismatch feedback:** when `Log reading` records a hand pH/EC value that triggers `pen_mismatch`, the toast/banner notes the disagreement with a direct link to the node's calibration wizard.

---

## 5. Testing & Verification Plan

- **Protocol (`packages/protocol`):** Zod tests + JSON Schema regeneration + valid/invalid fixtures for all new `config/desired`, `cmd`, `cmd/result`, and `event` shapes.
- **Server (`server/`):** unit & integration tests (testcontainers Postgres + Mosquitto) for:
  - `rpc.ts` (success, error, timeout, offline/asleep rejection, concurrent requests).
  - `adopt.ts` (per-entity binding, re-binding history preservation, WS-ALR-05 risky gate, simulated fence, WS-VER-01b `verified_at` + `commissioning` record, `meta` diff unbound detection).
  - `calibration.ts` (full pH/EC/moisture state machine against simulated node, slope < 85 % alert, `calibrate` care rule reset, `pen_mismatch` open + close on agreeing pen read).
  - `light.ts` (attention priority computation, `set_attention` push without bumping `config.rev`, `attention_ack` on battery task close, global vs per-node quiet hours resolution).
  - `config_out_of_sync` alert (mains timeout, rejected config, battery next-wake grace) & `stale_entity` scaling with `chem_s`.
  - Backup & export round-trip including `calibration`, `node.rack_id/chem_s/tds_factor/light_config`, `binding.verified_at`, and `commissioning.node_id` (excluding simulated nodes).
  - MCP tool tests + activity-log coverage test.
- **Web (`web/`):** Vitest component tests for `AdoptSheet`, `BindingsSheet`, `CalibrateSheet`, `Node` detail M5b sections, and `Settings › Nodes` status-light controls.
- **UI/UX Review:** `/ui-ux-review` multi-pass gallery across `1440×900`, `920×900`, `390×844`, dark & light modes, all 5 palettes.
