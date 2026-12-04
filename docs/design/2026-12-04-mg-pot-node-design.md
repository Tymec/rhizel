# Pot node, app side (MG)

> **Status:** Approved · 2026-12-04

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
| `hydroculture` | float at MIN | Refill, due after N rest days (default 2) |
| `kratky` | float dropped | Refill, now |
| `water_culture` | float dropped | Top up, now |

- A reading task also opens while watering is softened or paused (settling in, resting, display).
- The interval task is the fallback while the node is offline, the probe is uncalibrated or the trigger check
  (WS-VER-01b) hasn't passed.
- The task closes when the reading recovers (moisture: dry level + 5 points). A sensor close logs no care.
- Water temperature uses the existing `water_c` target and alerts.

## Node templates

A **node template** is a saved node setup. It is not an automation and not a care rule.

| Field | Choices |
|---|---|
| Name, icon | free text, icon set |
| Pot type | soil, hydroculture, Kratky, water culture |
| Plug sensor | moisture probe, float, water temperature, none |
| Trigger | Water, Refill or Top up: at once or after N days |
| Button | Watered, Fed, Misted, Checked, Nothing |
| Wake interval | 60 s – 86 400 s, default 10 800 s |
| Status light | on/off, quiet-hours override |

- Four built-ins, read-only, can be duplicated. The grower's own are made in Settings.
- Pairing offers templates or **Custom** (the same fields, for this node), with "save as template".
- A node keeps its **own copy** of the settings. Editing a template changes no node; after saving, "apply to
  nodes using this template" is offered.
- The trigger is stored as its own piece of data, so automations can later replace it.
- A template only goes on a system of its pot type.

## Button

- A press wakes the node at once (FW-PWR-02). It publishes event `button_press` with its time, plus fresh
  readings. If it can't connect, it keeps the press and sends it at the next successful wake.
- The **server** decides what the press means, so a changed action applies at once.
- Watered logs the pot's water care (Refill / Top up on water pots). Fed logs watering and feeding. Checked logs
  a pest and health check. Each completes the matching open task; with none open it still logs. Nothing only
  sends readings.
- Repeats within 10 minutes count once. A wrong press is undone by deleting the log entry.
- Hold 3 s (setup) and 10 s (re-pair) are fixed.

## Dry level

- Species data gets an optional dry level (percent of calibrated moisture); 30 % when absent. A plant can
  override it. A pot with several plants uses the first living one, as watering intervals do now.
- After 5 waterings with a reading from before each, the app compares their median with the current level. If
  they differ by 5 points or more it suggests the median. Accept or dismiss; a dismissal waits for 5 more.

## Contract changes (spec 03)

1. Event `button_press` (`ts`, empty `data`).
2. Floats: one entity `level_pot`, replacing `level_min` / `level_roots_dry` / `level_top_up`. The pot type
   gives it its meaning. It never raises `level_low` or `level_critical`.
3. **Status colour for a sleeping node.** The node can't know a pot is dry. `config/desired` gets
   `attention: { state, since }` for battery nodes; after publishing readings the node waits up to 2 s for the
   updated retained config before sleeping. States as on other nodes: attention (a task is due), warn (an
   open warning), ok.

## Data, tools, simulator

- New table `node_template` (own templates only), node settings stored per node, dry-level override and
  suggestion state. All in export and backup with a restore test. One forward-only migration; existing nodes
  get the settings matching what they do now.
- Assistant tools: list, create, update, delete templates (delete asks first), set a node's settings, apply a
  template, set a plant's dry level, accept or dismiss a suggestion. Templates are grower content, not app
  settings.
- Simulator: a pot node per pot type, drying and level drops, a button press, offline buffering.
- Specs updated in the same change: 01 §2a, 02 §2a, 03, 04, 05.

## Left to the builder

Table layout, module boundaries, screen layout (phone and PC mockups come before the build).

## Too much light

The roadmap asks for amber on too much light. There is no light target or alert, so MG covers water and battery
only; too much light is left to automations. The roadmap row changes in the same change.
