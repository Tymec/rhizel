# Pot node, app side (MG)

> **Status:** Built · 2026-12-04 · milestone MG (released in 0.7.0, with simulated nodes) · Historical record: code and docs/spec are the source of truth.

## Why

Plants in different rooms each need their own sensor. A battery node on one passive pot (01 §2a) should make
care tasks due from what the pot actually does, and let someone care for the plant from a button, without the app.

**Goals**
- Soil, hydroculture, Kratky and water culture pots: readings make the care tasks due.
- Node templates, built in and the grower's own.
- A button whose action is chosen in the app.
- A "dry" level per species, adjustable per plant, with a suggested change learned from waterings.
- Everything works on simulated nodes. Assistant tools ship with it.

**Non-goals**
- Firmware (the maintainer's; this design only changes the contract).
- Automations: user-defined "when this happens, do that". Later, after 1.0.
- Requesting a new template from the app (later).
- pH/EC on a pot node, moving water.

**Anti-goals**
- A button that can be set to something that locks the grower out of setup or pairing.
- A threshold that changes without the grower accepting it.
- An edit to a template silently changing nodes already in use.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Extend the existing engine: the pot's type decides what a reading means | Least new code, tasks and tools behave as today; new behaviours need code |
| B | A separate pot-node module with its own states | Self-contained, but duplicates task opening, closing and pausing |
| C | User-defined rules now | Most flexible; needs an editor and far more testing for four known cases |

## Already built

Wake interval setting, offline detection scaled to it, `battery_low`, moisture calibration, adoption with
per-sensor bindings, `attention_ack` when a task closes, a simulated soil pot node.

## Behaviour

| Pot type | Reading | Task |
|---|---|---|
| `soil_pot` | moisture at or below the plant's dry level | Water, now |
| `hydroculture` | float at MIN | Top up, due after N rest days (default 2) |
| `kratky` | float dropped | Top up, now |
| `water_culture` | float dropped | Top up, now |

- A reading task also opens while watering is softened or paused (settling in, resting, display).
- The interval task is the fallback while the node is offline, a moisture probe is uncalibrated (no `q=ok`), or
  a float's trigger check (WS-VER-01b) hasn't passed. Built by generalising today's level-watched check (any
  watched role, any of the pot's care kinds).
- Only soil (`water`) and Kratky (`top_up`, 7 d) have an interval. Hydroculture and water culture have none, so
  in fallback the app shows the pot as "not watched" instead.
- The task closes when the reading recovers (moisture: dry level + 5 points). A sensor close logs no care but
  moves the care rule's anchor, so the fallback counts from the last recovery, never from a stale log.
- Any care log of the pot's kind (button, app, assistant) starts the same 30-minute pause as a task close.
- Water temperature uses the existing `water_c` target and alerts, except hydroculture and water culture: no
  default alert there (room-temperature water); recorded and charted, alerts only once the grower sets a target.
- The pot type is the attached system's type, never stored on the node, so moving the node or changing the
  system's type changes it. A node on a system that isn't a passive pot stays in fallback.
- Care kinds: Water = `water`, Top up (also "refill" in copy) = `top_up`, Fed = `feed` plus the pot's water kind,
  Misted = `mist`, Checked = `check`.
- `level_pot` is `true` while water is above the mark on every pot type; hydroculture "at MIN" = `false`
  (firmware inverts a reed switch if needed).
- An empty pot (no living plant) opens no reading task.
- A "not watched" pot gets one quiet line at the foot of Today, never a task or an alert.
- Fallback lag: with a 24 h interval the node only counts as offline after about 48 h, so the fallback can lag up
  to two days, and a dry reading can arrive up to one interval late.

## Node templates

A **node template** is a saved node setup. It is not an automation and not a care rule.

| Field | Choices |
|---|---|
| Name, icon | free text, icon set |
| Pot type | soil, hydroculture, Kratky, water culture |
| Port A / port B | per port: moisture probe, float, water or soil temperature, none (01 §2a) |
| Trigger | Water, Refill or Top up: at once or after N days |
| Button | Watered, Fed, Misted, Checked, Nothing |
| Wake interval | 60 s – 86 400 s, default 10 800 s |
| Status light | on/off, quiet-hours override |

- Four built-ins, read-only, can be duplicated. The grower's own are made in Settings.
- Pairing offers templates or **Custom** (the same fields, for this node), with "save as template", in setup
  step 1 under the pot picker. It lists only templates of the chosen pot's type. The wizard stays at 3 steps.
- Settings › Nodes gets three tabs: Nodes, Templates, Defaults (status lights, TDS factor, dry-level suggestions).
- A node keeps its **own copy** of the settings. Editing a template changes no node; after saving, "apply to
  nodes using this template" is offered.
- The trigger is stored as its own piece of data, so automations can later replace it.
- A template only goes on a system of its pot type.
- Built-ins live in code: a node points at a built-in key or a template uuid (ON DELETE SET NULL); backup restores
  templates before nodes.

## Button

- A press wakes the node at once (FW-PWR-02). It publishes event `button_press` with its time, plus fresh
  readings. If it can't connect, it keeps the press and sends it at the next successful wake.
- The **server** decides what the press means, so a changed action applies at once.
- Watered logs the pot's water care (Refill / Top up on water pots). Fed logs watering and feeding. Checked logs
  a pest and health check. Each completes the matching open task; with none open it still logs. Nothing only
  sends readings.
- The server handles a wake's `button_press` before its readings. A reading taken at or before the press (plus a
  short grace) never opens a task, so the same wake's dry reading doesn't reopen Water.
- Backdating: the log time is the press `ts` (an unbelievable `ts` falls back to arrival). A buffered press
  completes only a task created before it, with that time as done; if a newer log of the kind exists, it does
  nothing.
- Any log of the kind on the pot in the last 10 minutes (app, button, assistant) makes a press do nothing.
  Activity still shows the ignored press, with the reason.
  Redeliveries are deduped by node + press `ts`; one whose earlier delivery failed to log its care tries again.
  A wrong press is undone by deleting the log entry.
- Hold 3 s (setup) and 10 s (re-pair) are fixed.
- Accepted only from an attached battery pot node. Shown in Activity with the node as the actor.

## Dry level

- Species data gets an optional dry level (percent of calibrated moisture); 30 % when absent. A plant can
  override it. A pot with several plants uses the living one placed earliest (deterministic; the current
  watering-interval lookup gets the same order).
- Stored as `dry_pct` in the species profile, so plant `care_overrides` and the existing tools override it with
  no new column.
- After 5 waterings with a reading from before each (the last reading at least 10 minutes before the care,
  taken after the latest calibration), the app compares their median with the current level. If
  they differ by 5 points or more it suggests the median. Accept or dismiss; a dismissal waits for 5 more.
- Suggestions can be turned off in Settings › Nodes › Defaults (on by default). Off hides open suggestions and
  stops new ones; levels already set stay. A setting, so app-only.

## Contract changes (spec 03)

1. Event `button_press` (`ts`, empty `data`).
2. Floats: one entity `level_pot`, replacing `level_min` / `level_roots_dry` / `level_top_up`. The pot type
   gives it its meaning. It never raises `level_low` or `level_critical`: the server refuses those roles for it.
   The rename touches the `pot-node-kratky` meta fixture, the ingest test, web strings and specs 01, 03, 06;
   the 2026-11-25 protocol design stays as history. New fixtures for `button_press` and the attention payload.
3. **Status colour for a sleeping node.** The node can't know a pot is dry. The server answers **every** wake of
   a battery node with the existing `set_attention` cmd, about 300 ms after the wake's last state or event,
   flushing that node's samples at once instead of waiting for the writer's timer. The node waits for it, 2 s
   at most, then sleeps. Config `rev` stays for real config only. `attention_ack` stays as the "done in the app
   while I slept" signal. FW-PWR-01 (wake order) and FW-PWR-03 change in 02.
   States as on other nodes: attention, warn (an open warning), ok. **Attention** on a pot node = a reading task
   due today or earlier, or (in fallback) a due interval task of the pot's care kinds. Not-yet-due reading
   tasks and the system's one-off reminders don't count.

## Data, tools, simulator

- New table `node_template` (own templates only), node settings stored per node, dry-level override and
  suggestion state. All in export and backup with a restore test. One forward-only migration; new columns are
  nullable or defaulted, null on non-pot nodes. Existing pot nodes get trigger off (what they do now) and keep
  their wake interval (desired config `report_s`, then `node.report_s`, then 10 800).
- Assistant tools: list, create, update, delete templates (delete asks first). A node's settings and "apply
  template" extend `update_node` / `update_node_config` (apply to several nodes asks first); `get_node` shows
  them. The dry level goes through `update_plant` overrides; accept or dismiss a suggestion. Templates are
  grower content, not app settings.
- Simulator: a pot node per pot type (existing simulated nodes default to soil), drying and level drops, `top_up`
  reactions on float pots, a button press, the wait for the server's answer, offline buffering.
- `list_not_watched` reads the pots nobody is watching (the list behind Today's quiet lines).
- Specs updated in the same change: 01 §2a (incl. the per-wake wait in the battery table), 02 §2a, 03, 04, 05,
  06 (WS-DET-04 names the floats).

## Left to the builder

Table layout, module boundaries.

## Too much light

The roadmap asks for amber on too much light. There is no light target or alert, so MG covers water and battery
only; too much light is left to automations. The roadmap row changes in the same change.

## Follow-up

A soil pot's plant page has no Readings card yet: the soil moisture value with a bar and a mark at the dry level
("Dry at 30 % · 11:30"), and under it, while the probe isn't calibrated, "Needs calibrating · watering stays on the
7-day schedule · Calibrate". Plant views carry the dry level and care status already carries the watch reason, but
the latest soil moisture value is only on the node and system pages, so the card needs the newest probe value in
the plant's view (a small server addition) and a Calibrate link into the node's calibration sheet.
