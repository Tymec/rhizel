# Nodes in the app, part 1: charts, alerts and sensor tasks (M5a)

> **Status:** Built · 2026-11-28 · milestone M5, first part (M5a) · built and tested on simulated nodes ·
> mockups: phone + PC boards for Today, the system page, the chart, targets, alerts and notification categories ·
> Historical record: code and docs/spec are the source of truth. As built: see [As built](#as-built) at the end
> (later rulings and details the sections below don't have).

M5 ([roadmap](../spec/05-roadmap.md)) is split in three, built in this order:

- **M5a (this design):** charts, targets and alerts with notification categories, sensor-triggered care tasks,
  live updates.
- **M5b:** the adoption wizard with per-entity bindings, the calibration wizard, status lights and their quiet
  hours. These need new parts of the firmware contract (`cmd` / `cmd/result`, new `config/desired` fields), which
  the owner reviews first.
- **M5c:** the safety page and the monthly sensor test. Leaks, the safety bus and `SAFE_HOLD` belong to the rack
  node (M3); M5c waits for a simulated rack node.

## Why

Since M2, a node only shows values. A pH that climbs to 7.5 or water at 27 °C is seen only by someone who opens
the app and looks. M5a makes node values work for the grower: they can look back at them (charts), they hear about
what's wrong now (alerts, on the channels and categories they pick), and what's due shows up in Today the way
hand-logged readings already make it (sensor tasks).

**Goals**
- **Charts** of every node value, with the target range behind the line and hand-logged readings and care on it.
- **Targets per system:** from the plants by default (as today), with the grower's own values on top.
- **Alerts** for what's wrong now: in the app (Today, the system page, an Alerts list) and, by category, on
  phones and Apprise destinations.
- **Notification categories** picked per destination.
- **Sensor tasks:** node values open and close the same adjust and refill tasks a hand-logged reading does.
- **Live updates:** values, alerts and tasks reach an open app within ~2 s (04 §7), with no 5 s polling.
- Assistants can read alerts, charts and targets, acknowledge alerts and set targets (memory: MCP parity).

**Non-goals (M5b, M5c, MG or later)**
- Calibration and the `uncalibrated` / `calibration_due` / `probe_slope_low` / `pen_mismatch` alerts. A value
  with `q=uncalibrated` (or any quality other than `ok`) is a gap on the chart and never opens an alert or a task.
- Status lights, node-side quiet hours, `attention_ack`, the adoption wizard, `config_out_of_sync`.
- Leaks, the safety bus, `SAFE_HOLD`, the safety page, the monthly test (WS-ALR-01/03/04, WS-VER-02).
- Pot-node care (water when dry, the float presets, "just watered"): MG.
- Alerts that move water or act on anything. Alerts and tasks only tell.

**Anti-goals**
- **Notification spam.** A value that hovers at a limit must not open and close an alert every minute; a broker
  outage must not send one "offline" per node; a task the grower just did must not come back a minute later
  because the water is still mixing.
- Simulated values reaching real notifications.
- An alert check that slows down or crashes ingest.

## Approaches considered (picked with the owner, 2026-11-28)

1. **Live updates.** (a) **Server-sent events (picked):** one `GET /api/events` stream per open app; it works
   through the reverse proxy and is one-way, which is all M5a needs. The app falls back to today's 5 s refetch
   while the stream is down. (b) A WebSocket: two-way, not needed, harder through a proxy. (c) Keep the 5 s
   refetch: no new parts, but charts lag and every open app keeps polling.
2. **When alerts are checked.** (a) **Both (picked):** each value is checked as it's written, so an alert opens
   in seconds, and a sweep every minute handles what happens through silence (a node offline, a sensor gone
   quiet, a value that must stay out for 10 min). (b) The minute sweep alone: simpler, up to a minute late, and it
   re-reads values ingest already had.
3. **Charts.** (a) **uPlot (picked):** ~45 KB, fast with a month of 5-minute points, easy to style plainly.
   (b) Recharts: React-friendly, heavier and slow with many points. (c) Hand-drawn SVG: no dependency, but hover,
   zoom and axes built by hand.

## Design

### 1. Targets (`server/src/rules/targets.ts`)

A system's targets per metric are its plants' overlap (`systemTargets`, as today), replaced per metric by the
grower's own values when set. **Metrics:** pH, EC, water temperature, air temperature, humidity.

| Metric | Default range | Alert band (critical) | Out for | From |
|---|---|---|---|---|
| pH | plants' overlap | none by default | 10 min | species profile |
| EC | plants' overlap | none by default | 10 min | species profile |
| Water °C | — | warn > 24, critical > 26 (Q6) | 10 min | built-in |
| Air °C | none | none | 10 min | the grower only |
| Humidity | plants' overlap | none | 30 min | species `humidity_pct` |

- **Table `target`** (migration, one for the branch): `system_id`, `metric`, `min?`, `max?`, `crit_min?`,
  `crit_max?`. One row per system and metric, only where the grower set something; no row = the default. Targets
  stay on the system, not the node, so swapping a node keeps them.
- **A reservoir shared by several systems** (builder's call): water metrics (pH, EC, water °C, level) are about
  the water, so they're checked once per reservoir. Its default range is the overlap of the plants on all its
  systems, and the grower's targets are edited on the reservoir's own system (`reservoir.system_id`) and shown as
  "set on Rack tote" on the others. It opens **one** alert (scope `reservoir`) and **one** task (on the
  reservoir's own system), and both show on every system that shares it. Air metrics stay per system.
- **Water °C defaults** (04 §4, Q6): the plants' `water_c` range is the band on the chart only. Alerts use the
  built-in warn above 24 °C and critical above 26 °C, plus warn below 15 °C (builder's call: roots stall in cold
  water). They apply with no plants too. The grower's own values replace them.
- **Hysteresis:** a value counts as back in range only 5 % of the range's width inside it (pH 5.8–6.3: back
  below 6.275). **Out for:** the value must stay out for the time above before anything opens; one reading back
  in range restarts the clock. Values with a quality other than `ok` are ignored.
- **System page › Targets** (a card, edited in a sheet): each metric shows "5.8–6.3 · from your plants" or
  "5.8–6.2 · yours" with **Use the plants' range** to go back. Water °C shows its two alert limits.

### 2. Alerts and tasks: which does what

An **alert** says something is wrong now and nothing in Today fixes it; a **task** says something is due. A
condition opens one or the other, never both, so the grower sees one thing:

| Condition | Opens | Severity | Category | Closes when |
|---|---|---|---|---|
| pH / EC outside the target | task `ph_adjust` / `ec_adjust` (as a hand-logged reading does) | — | Sensor tasks | back in range (with hysteresis) |
| pH / EC outside a critical band the grower set | alert `out_of_range` | critical | Urgent | back inside the band |
| Water warmer than 24 °C (or the grower's max) | alert `out_of_range` | warning | Warnings | back under, with hysteresis |
| Water warmer than 26 °C (or the grower's critical) | the same alert, raised | critical | Urgent | back under |
| Water colder than 15 °C (or the grower's min) | alert `out_of_range` | warning | Warnings | back over, with hysteresis |
| Air °C / humidity outside the grower's own target | alert `out_of_range` | warning | Warnings | back in range |
| `level_low` false (water below the mark) for 10 min | task `top_up` (litres suggested as today) | — | Sensor tasks | `level_low` true again |
| `level_critical` false (water below the mark) | alert `level_critical` | critical | Urgent | true again for 2 min |
| Node offline: mains > 5 min, battery 2 × `report_s` + 5 min | alert `node_offline` | warning | Node health | the node is heard from |
| Battery ≤ 20 % | alert `battery_low` | warning | Node health | ≥ 25 % |
| A bound sensor silent for 3 × its interval (node still online) | alert `stale_entity` | warning | Node health | a value arrives |
| The server can't reach the broker for 5 min | alert `broker_down` (one, not one per node) | warning | Node health | connected again |

- **One alert per scope, kind and metric** at a time; a warning that turns critical is raised in place (and
  notified again), and it lowers in place too. While `broker_down` is open, `node_offline` and `stale_entity`
  don't open, and nodes get a fresh 5-minute grace after the broker comes back and after a server start.
- **Sensor tasks** reuse `task` with `source = 'reading'` and the limits of hand readings (`effectiveLimits`);
  node values open, update and close them in `care/sensorTasks.ts`, hand readings still in `checkReadingTargets`. The task text gains the dose
  when the system has the product on its shelf (`gear/dose.ts`): "pH 6.6 · target 5.8–6.3 · about 1.2 ml pH-down
  for 18 L". **After a sensor task is done**, the same metric doesn't open a new task for 30 minutes (mixing time),
  then opens one if it's still out. Done, snooze and skip work as on any task.
- **Hand-logged and node values share the task** (builder's call). A hand reading keeps today's behaviour:
  it opens or closes the task at once, with no "out for" wait. Node values open it only after the "out for" time
  and close it with hysteresis. A hand reading in range closes a task the node opened, and that starts the same
  30-minute pause, so the pen gets the last word for a while. After the pause, the node can open the task again if
  it still reads out of range ("the pen and the node disagree: calibrate the probe" goes in the task text when
  that happens twice within a day). The 30-minute pause applies only to closes by the grower (done, or a hand
  reading), never to an automatic close.
- **A sensor `top_up` and the interval rule** (builder's call, as 04 §4a says for pot nodes): while the system
  has an online node with a bound `level_low`, the `top_up` interval task is hidden and the sensor decides.
  The interval comes back as a fallback while that node is offline. Doing the sensor task logs the top-up as
  usual, which moves the rule's clock on too.
- **Acknowledging** ("Got it") marks an alert as seen: it stops repeats and drops off Today, but it stays open on
  the system page until the condition clears. An alert can't be closed by hand: it closes when the condition does.
- **Test systems:** alerts and sensor tasks open as on any system (marked "Test"), but send nothing unless
  **Settings › Developer › Notify for test systems** is on (off by default). Simulated data never reaches a real
  system (M2 fence).
- **Activity:** opening, raising, lowering and closing are written by the automation "Sensor check" with the
  inputs as the reason (value, range, how long it was out); acknowledging is written by whoever did it. Alerts join
  the system's History.
- **Colour** (08 style guide): out-of-range and node alerts use `--warn`, critical ones filled and labelled
  "Urgent". `--danger` stays for leaks and safety (M5c).
- **Table `alert`:** `id`, `scope_type` (`system` | `reservoir` | `node`), `scope_id`, `kind`, `metric?`, `severity`,
  `opened_at`, `closed_at?`, `acked_at?`, `acked_by?`, `value?`, `limit?`, `test` (boolean), `notified_at?`. The
  `pending` "out since" clocks live in memory (a restart starts them again, which only delays an alert).

### 3. Notification categories

The existing per-destination topics grow from `digest` and `alert` to:

| Category | What | Default on a new destination | Quiet hours |
|---|---|---|---|
| Daily digest | the morning summary (as today), now with open alerts and sensor tasks | on | at its set time |
| Urgent | critical alerts | on | **ignored** (04 §4); repeated every 30 min until "Got it" |
| Warnings | water too warm, air or humidity off | on | held until quiet hours end, then sent once if still open |
| Node health | offline, battery low, a sensor gone quiet, the broker | on | held, as warnings |
| Sensor tasks | a node made a task due | **off** (they show in Today and the digest) | held |

- **Migration:** a destination that had `alert` gets Urgent, Warnings and Node health; `*` keeps meaning
  everything, future categories included.
- **Settings › Notifications:** each phone and destination shows its categories as plain switches ("Urgent",
  "Warnings", …) with one line each saying what it covers. **Send a test** per category.
- **Messages** are short and plain: "Pepper bucket: water is 26.4 °C (limit 26)", tapping opens the system.
  A closed alert sends nothing ("all good" messages are spam), except an Urgent one: "Pepper bucket: water back
  to 24.8 °C".

### 4. Charts

- **Where:** tapping pH, EC or water °C on a system's readings card, or any value on a node page, opens its chart: a sheet on the
  phone, a panel next to the readings on a PC. Range chips **24 h · 7 d · 30 d · 1 y**, the target range shaded
  behind the line, the alert limits as thin lines, hand-logged readings as dots, care that changes the value
  (pH adjust, nutrients, top-up, reservoir change) as small marks under the axis, and gaps where the node was
  offline. Hover or touch shows the value and time. Min / average / max for the range under it.
- **Data:** `GET /api/systems/:id/series?metric=…&range=…` (the system's bound node values for the metric across
  the nodes it had over time, plus hand-logged readings and care marks) and
  `GET /api/nodes/:id/entities/:entity/series?range=…` (any entity, including unknown ones). Raw samples for 24 h,
  5-minute averages for 7 d and 30 d, hourly for 1 y; at most ~2 000 points per line.
- **Binary sensors** (water levels) draw as a step band (on / off), not a line.
- **Library:** uPlot behind one `<Chart>` component, styled from the theme tokens (08 style guide).

### 5. Live updates (`GET /api/events`)

- Server-sent events, session or `api`-scope auth, one stream per open app. Events: `sample` (system or node,
  entity, value, quality, time), `alert` (opened, changed, closed), `task` (opened, closed), `node` (status).
  Each event carries ids only plus the value; the app updates its cached queries or appends to an open chart.
- Heartbeat comment every 25 s so proxies keep it open. On a drop the app retries with backoff and uses the 5 s
  refetch until it's back. Samples are coalesced to at most one per entity per second.
- An in-process event bus (`server/src/events/bus.ts`) feeds both the stream and the alert checks.

### 6. Where alerts show

- **Today:** an **Alerts** section on top, only when something is unacknowledged: one row each (system, what,
  since when, **Got it**). Nothing shows when all is well.
- **System page:** a calm banner per open alert above the readings (critical in the alert colour, warnings muted),
  and the readings card marks the value that's out.
- **Alerts list** (`/alerts`, from the bell on Today and the PC sidebar): open first, then the last 30 days,
  filterable by system. Developer mode doesn't change it; test systems are marked.
- **Node page:** its own `node_offline` / `battery_low` / `stale_entity` alerts.

### 7. Assistants (MCP)

Read: `list_alerts` (open or recent, by system), `get_series` (a metric or entity over a range, downsampled to
≤ 200 points plus min / avg / max), targets in `get_system`. Write: `ack_alert`, `set_targets` (per metric, or back
to the plants' range). Notification categories stay app-only (settings).

### 8. Data, backup, export

- New tables `target` and `alert` in one migration, forward-only; nothing to backfill (no rows = defaults, no
  alerts yet). `notify_target.topics` and `push_device.topics`: `alert` → `urgent`, `warnings`, `node_health`.
- Both tables go into `EXPORT_TABLES` and the backup with a restore test; test-system rows are left out, as in M2.

### 9. Simulator and tests

- New scenarios in `server/src/scripts/sim/scenarios/`: a pH that drifts out and is fixed (`ph-drift`) and a level
  sensor that trips (`level-trip`). Water warming to 27 °C and a node that goes offline and comes back reuse M2's
  `heatwave` and `node-offline`. A broker outage can't be simulated; tests cover it.
- Tests cover hysteresis and the "out for" clocks on a fake clock, warn → critical → warn → closed, the 30-minute
  pause after a sensor task, quiet-hours holding, `broker_down` suppressing `node_offline`, test-system fencing,
  the SSE stream (auth, heartbeat, coalescing) and the topic migration on a copy of a populated database.

### 10. Docs

`04-server.md` (`rules`, `alert` and `target` as built, the categories), `05-roadmap.md` (M5 split into a/b/c),
`03-mqtt-protocol.md` untouched, `CHANGELOG.md` "Coming next".

## Left to the builder

- The chart's look within the style guide (line weight, band opacity, marks), checked on the mockups.
- How the in-memory "out since" clocks are keyed and pruned.
- SSE reconnect backoff numbers.
- The exact message wording, within the plain style above.

## As built

Later rulings and details, checked against the code at merge (code and docs/spec stay the source of truth).

- **Tables:** besides the columns above, `target.updated_at`, `alert.held_at` and `alert.urgent_sent`. The
  migration also adds `task.closed_by` (`grower` / `reading` / `sensor`), a `held` state on `notify_log`, the
  partial unique index `alert_open_uq` (one open alert per scope, kind and metric) and the new `topics` defaults.
- **Floats:** `level_low` has to read false for 10 min before the top-up opens; `level_critical` opens at once and
  clears after 2 min back above the mark.
- **Hysteresis with one limit** (an air °C max alone, say): 5 % of the limit's own value.
- **Air °C and humidity** (owner, at review): the plants' range only draws the chart band; only the grower's own
  limits raise alerts. A narrow houseplant range (50–60 %) would keep a warning open for months in a heated room.
  Water and chemistry stay as above.
- **Offline is one rule** (`server/src/nodes/offline.ts`): the Node offline alert uses it, and a sleeping battery
  node's status and level watch go offline by it too, so the timed top-up is back whenever the alert is open. A node
  whose broker LWT says offline shows offline and stops watching at once, before the alert's wait.
- **`stale_entity`:** 3 × the node's interval (60 s on mains, `report_s` on battery), not a per-sensor rate; only
  numeric sensors, so floats never go stale. Configurable sensor rates (M5b) will need a per-entity interval.
- **The 30-minute pause** after a sensor task starts on Done, a hand reading, and Skip; Snooze doesn't start it.
- **The dose:** the first non-archived `ph_down` / `ph_up` product on the shelf by name; its `dose_per_l` × the
  litres, else the last amount used on this system. Only pH gets a dose.
- **Digest:** lists open, unacknowledged, non-test alerts. A held Sensor tasks notice goes out after quiet hours
  only if the task is still open and under 24 h old.
- **Back to normal** is sent when an alert closes if Urgent was ever sent for it, even after it came down to a
  warning. Titles: "Urgent", "Needs a look", "Back to normal".
- **Tests per category:** one test button with a category picker; a **Who gets what** grid on the Notifications
  page shows every phone and service against every category.
- **Urgent** repeats every 30 min until Got it. Leak-class alerts repeating every 5 min (WS-ALR-01) come with M5c.
- **Level sensors and WS-VER-01b:** M5a's level alerts and tasks are notifications only; the sensor-trigger
  checklist gates interlocks and safety claims, which come with M5c.
- **SSE:** alert events are `opened` / `raised` / `lowered` / `closed` / `acked`; the stream sends `retry: 3000`
  and drops a client more than 1 MB behind. The app backs off 1 – 2 – 5 – 10 – 30 s and polls every 5 s meanwhile.
- **Today:** the alerts section is headed "Needs a look".
- **Chart marks** include `change_water`. Binary sensors draw as a step band only on node-entity charts.
- **Backup failed** moved from the old `alert` topic to Warnings, so quiet hours hold it.
