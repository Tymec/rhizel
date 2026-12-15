# Gear as data and light readings (MZ, slice 2)

> **Status:** Built · 2026-12-10 · MZ slice 2 of 3 · server, MCP and screens built (migration `0029_gear_data`) (released in 0.6.0).

Builds on slice 1 (`2026-12-10-areas-design.md`: areas, `whole_room`, area picks, `light_beside`, `/api/affects`,
"What affects it"), Gear (`2026-11-26-gear-design.md`) and Costs (`2026-11-26-costs-design.md`). Slice 3 is
`2026-12-10-mz-upkeep-photos-aliases-design.md`.

## Why

Today a lamp's state lives in its notes: "dimmed to 20 %, on 06:00–22:00, about 40 W, measured 23k lux at the
tray". The app can't use any of it. Energy cost is whatever number was typed as watts, so dimming a lamp means
redoing the sum by hand. A heat mat's setpoint and probe temperature, a fan's speed and every lux reading are
prose. And nothing tells a grower whether a seedling gets enough light for its species and stage.

**Goals:**
- **Gear state as fields:** a light's dim level and on/off times, a fan's speed, a heater's thermostat setpoint.
- **Measured watts** typed in (from a plug meter) override the estimate in energy costs.
- **The estimate follows the level:** dimming a lamp to 50 % halves its estimated energy from that day on.
- **Light readings:** lux on an area, system, vessel or plant, by hand; a heater's probe temperature, by hand.
- **Light range per species and stage** in the species files, as lux and as daily light integral (DLI), both
  optional; a plant shows its latest lux against it, with a rough DLI when a lamp with known hours reaches it.
- **A display choice:** Settings › General says which light measure the app shows: lux, DLI or both.
- MCP tools in the same slice.

**Non-goals:** controlling anything (switching, dimming: M3); alerts or tasks from lux or probe temperature; light
height above canopy, spectrum, PPFD meters; daylight hours for windowsills (no DLI without a lamp); sensor or MQTT
input (MQ, M3; the model is ready, see "Ready for MQ"); a `heat_mat` kind; the heated badge (slice 3).

**Anti-goals:**
- **Rewriting the past.** A level, schedule or measured-watts change starts a new cost period; earlier days keep
  their cost.
- **Anything required.** Every new field is optional; empty means today's behaviour exactly.
- **Gear state as a safety input.** Level, schedule, setpoint, probe temperature and lux never feed an interlock,
  cap, alert or the safety engine (06). They are records, and later reports, never permissions.

## What a new user sees (and doesn't)

| Screen | Added | Hidden until |
|---|---|---|
| Equipment sheet | one folded **Level and schedule** section (lights, fans, heaters only); "I measured it" link under Watts | opened; tools, pumps and "other" never show it |
| Equipment row | parts of the sub-line ("20 % · 06:00–22:00", "Speed 1 of 4", "Set 27 °C") | the field is set |
| Equipment page (new, decided Q1) | Now, Readings, This month | Readings: the first reading |
| Plant page | a light line in "What affects it", by the Light setting ("23k lx · in range · ≈ 26 mol/day") | a lux reading reaches the plant |
| More care sheet (plant), system/vessel "More", area menu | **Log light** row | never hidden, but not a tile |
| Species edit | Lux and DLI per stage, in the stage's existing folded details (both always, whatever the setting) | opened |
| Settings › General | one **Light** row: Lux / DLI / Both (default Lux) | never hidden; a display choice, like currency |

No new tab, tile or onboarding step. One new setting, the Light measure. A grower who never measures light never
sees a lux number.

## Approaches considered

### Where state lives
- **(picked) Nullable columns on `equipment`**, copied into `equipment_period` where they change energy. Typed,
  checkable, plain for MCP, and periods already keep cost history.
- Rejected: a `state jsonb` blob (no checks, every reader re-validates); a state time series (cost history already
  comes from periods; a second history would disagree with it).

### Measured watts
- **(picked) A field on equipment, snapshotted into periods.** A plug meter read once is a setting ("it draws 41 W
  at 20 %"), and periods keep history.
- Rejected: watts as hand readings averaged per day. That is what `power = metered` will do with real plugs (MQ,
  M3); doing it by hand now would give two meanings to one number.

### Lux and probe temperature
- **(picked) A new table `env_reading`** for readings of spaces and gear.
- Rejected: widening `manual_reading`. Its rows open adjust tasks, close reading tasks, raise `pen_mismatch` and
  are keyed on care scopes; lux on an area or a probe on a heater fits none of that.

### Light range
- **(picked) `lux: [min, max]` and `dli: [min, max]` per stage profile** (optional, like `ph`), with a fallback from
  the existing `light` level when a species has no lux range: low 500–2,500 lx, medium 2,500–10,000,
  bright_indirect 10,000–20,000, direct 20,000–50,000. Both are optional (decided Q2, 2026-12-10).

## Data model and migration

One forward-only migration (`0029_gear_data`). Only nullable
columns, a new table and new checks that hold for every existing row (all new columns are null): safe on a
populated database. **No backfill, no period rewrite.**

```
equipment
  level          smallint NULL   -- lights: dim %, fans: speed step
  level_max      smallint NULL   -- lights: always 100; fans: number of speeds (2–10), or 100 for a % control
  on_at, off_at  time NULL       -- lights only; both or neither, not equal; may cross midnight
  setpoint_c     real NULL       -- heaters only; 5–45
  measured_watts real NULL       -- > 0
  measured_level smallint NULL   -- the level when measured_watts was typed (null if no level then)
  checks: level between 1 and level_max; level and level_max both or neither; on_at/off_at both or neither

equipment_period
  used_watts real NULL           -- the watts the estimate used in this period (below); null on older periods

env_reading(id, target_type, target_id, metric, value real, time, note text NULL, data jsonb NOT NULL DEFAULT '{}',
            created_at)
  target_type: area | system | vessel | plant | equipment     -- ENV_TARGETS in packages/shared
  metric: lux (area, system, vessel, plant) | probe_c (equipment)   -- ENV_METRICS; pairing checked in the service
  data: { lights: [{ equipment_id, level, on_at, off_at }] }  -- reaching lights' state when read (lux only)
  index (target_type, target_id, metric, time)
```

- No foreign key on `target_id` (it points into the table its type names, like `photo`). Deleting an area,
  system, vessel, plant or equipment deletes its readings in the same transaction (the delete question counts
  them); retiring, archiving or ending keeps them.
- Kind rules in the service: `level` for lights and fans, `on_at/off_at` for lights, `setpoint_c` for heaters.
  Changing the kind clears fields the new kind doesn't have (as slice 1 does with `beside`).
- **Setting `light_display`:** `lux` | `dli` | `both`, default `lux`. One more key in the `setting` table (a
  key-value store, so no migration; a missing or invalid value reads as `lux`). It is a display preference, so
  it sits with the planned "Units, language & locale" settings (ML) and moves into that group when it lands.
  Readings, ranges and the stored `data.lights` are the same whatever it says.
- Species: no migration (profiles are jsonb). `ProfileSchema` gains `lux` and `dli` (`RangeSchema`, optional);
  built-in files get values; sync updates unedited built-ins only, so an edited one keeps its data and uses the
  fallback. Plant `care_overrides` take `lux`/`dli` for free (same schema).

## Behaviour rules

### Energy (one function, `usedWatts(e)`, called when a period is written)
1. `measured_watts` set: that, scaled by `level / measured_level` when both are known.
2. Else `watts` set and a level set: `watts × level / level_max` (watts now means **at full power**).
3. Else `watts` (today's rule).
The period stores `used_watts`; the engine's `energyFor` uses `used_watts ?? watts`, so periods written before this
slice cost exactly what they did. kWh = used watts × `hours_per_day` ÷ 1000. Fans scale linearly too: rough, and
a measured value fixes it. The room's "4 things · 165 W" total and the Costs lines show used watts.

### Build notes (server and MCP, decided while building)
- **First level refused** when the stored level is null, the request sets one, the equipment has `watts` and the
  request doesn't send `watts`. Not when there are no watts, not on later level changes.
- **Hours from times:** with both times set the server writes `hours_per_day` from them and ignores one sent in the
  same request; clearing the times keeps the last hours.
- **Batch targets** for lux are stored as their vessel. A reading time may be at most five minutes ahead (clock skew).
- **Kind change** clears level, schedule and set point the new kind lacks (a fan's speed steps don't become a light's
  dim %; a fan in percent keeps its level); measured watts stay, but stop scaling.
- **`delete_reading`** looks for a care reading id first, then an env reading id.
- **`get_series`** takes `target_type + target_id + metric` (`lux` | `probe_c`) for hand readings, each point marked
  `source: "hand"`; mixing it with `system_id` or a node is refused.
- **Light range** is a plant override, else the stage's `lux`, else the band of its `light` level.

### Watts change meaning once a level is set
Today `watts` is "about what it uses". Setting a **first** level on equipment that has watts would silently cut its
cost (40 W × 20 % = 8 W). So the server refuses that save (400) unless the same request sends `watts` too, and the
sheet asks once, in place: "Is 40 W what it uses now, at 20 %?" **Yes** sends `watts = 40 ÷ 0.20 = 200` (the cost
stays 40 W); **No, 40 W is full power** sends 40. MCP gets the same refusal with a plain message.

### Schedule
`on_at`/`off_at` in the app's time zone. When both are set the server writes `hours_per_day` from them (16 h for
06:00–22:00) and the sheet shows hours read-only; clearing them leaves the last hours editable. The schedule says
nothing about whether the lamp is on now (no switching until M3).

### Measured watts
Typed with the current level stored beside it. Changing the level later scales it (rule 1); the sheet shows
"Measured 41 W at 20 % · ≈ 62 W at 30 %" and "Measure again" clears it. Clearing it returns to the estimate.

### Readings
- One value per row; `time` defaults to now and may be back-dated (not in the future). Lux 0–200,000; probe
  −10–60 °C. Delete is allowed (asks once in the app; elicitation over MCP).
- On a lux reading the server stores the state of the lights reaching the target right then (`data.lights`), so
  later the app can say "read at 20 %; the lamp is at 30 % now" (muted hint, nothing recalculated).

### A plant's light (worked out live, in `/api/affects`)
- **Lux:** the newest reading among the plant, its vessel or system, and that one's area; ties go to the most
  specific. Older than 30 days: shown with its date, no verdict.
- **Range:** the plant's effective profile `lux` for its stage; else the fallback from `light`; else none.
- **Verdict:** Low / In range / High against the range. Text only; no alert, no task, no colour beyond the style
  guide's muted/warning tones.
- **DLI:** worked out whatever the setting says (it only changes what is shown), and only when a light reaches
  the plant (under or beside) and has hours: lux ÷ 70 (≈ PPFD for white LEDs) × the longest reaching light's
  hours × 0.0036, rounded ("≈ 26 mol/day"), compared with `dli` when present. A windowsill without a lamp has
  no DLI.
- **What the Light setting shows** (display only, in the app; never in what is stored or what MCP returns):
  - **Lux** (default): the lux and its verdict against the lux range. DLI is not shown.
  - **DLI:** the DLI and its verdict against the `dli` range. When no DLI can be worked out (no lamp, or no
    hours), the line falls back to lux, marked as lux, so it is never empty for a plant that has a reading.
    A stage with no `dli` range shows the number without a verdict.
  - **Both:** lux with its verdict, then the DLI with its verdict when there is one ("23k lx · in range · ≈ 26
    mol/day · in range").
- Areas, systems and vessels show their own latest lux without a verdict (their plants can differ).

## Ready for MQ (not built here)
- MQ maps a topic to "a metric on an area, plant or equipment". `env_reading`'s `(target_type, target_id, metric)`
  is that key. The read side goes through two functions, `latestEnv(target, metric)` and
  `envSeries(target, metric, range)`; MQ adds bound samples as a second source there, and hand rows stay.
- Real watts: MQ and M3 use the reserved `power = metered` with a bound watts entity; `energyFor` integrates the
  day's samples and falls back to the period's `used_watts` on days without data. Nothing in this slice blocks it.
- A dimmer that reports its level later writes the same `level` column through the same service. Still never a
  safety input.

## API
- `POST/PATCH /api/equipment`: `level`, `level_max`, `on_at`, `off_at`, `setpoint_c`, `measured_watts`
  (`measured_level` is set by the server). `EquipmentView` adds them plus `used_watts` and `latest_probe`
  (`{ value, time } | null`).
- `POST /api/env-readings` `{ target_type, target_id, metric, value, time?, note? }`;
  `GET /api/env-readings?target_type&target_id&metric&from&to` (newest first, paged);
  `DELETE /api/env-readings/:id`. A plant or batch target is refused for `probe_c`; a batch resolves to its vessel.
- `GET /api/light?type=plant|system|vessel|batch|area&id=` (new; `/api/affects` stays the array of slice 1) answers
  `{ light: { lux, from, time, stale, range, range_from, verdict, dli, dli_range, dli_verdict, changed_since } | null }`
  for a plant, and `{ lux: { value, time } | null }` for the rest (a batch answers for its vessel). A plant's `light`
  is null for an ended or unplaced plant.
- `GET /api/equipment/:id` (for the page; new in this slice): the view plus `reaches`, this month's electricity and its readings
  (lux readings on what it reaches, for lights; probe readings, for heaters).
- Activity: `equipment.update` records level, schedule, setpoint and measured-watts changes;
  `env_reading.create`/`.delete`. The activity coverage test grows with them.
- `PATCH /api/settings` takes `light_display`. `GET /api/light` always returns lux, DLI and both verdicts; the
  web picks what to show from the setting.
- Offline: logging a reading joins the offline queue (same shape as care readings); equipment edits stay online.

## MCP (same slice)
- **New:** `log_env_reading` (lux on an area, system, vessel, plant or batch; `probe_c` on equipment; value, time,
  note). One tool, not two, to keep the list short.
- **Changed:** `add_equipment`/`update_equipment` take the new fields (and refuse a first level without `watts`,
  saying why); `list_equipment` returns them with `used_watts` and `latest_probe`; `get_plant` adds `light`;
  `get_vessel`, `get_system` and `list_places` areas add `lux` (value, time); `get_series` accepts
  `target_type + target_id + metric: lux | probe_c` for hand readings (MQ adds samples to the same call);
  `delete_reading` also takes an env reading id (elicitation as today); species tools take `lux`/`dli` through the
  shared schema.
- Nothing settings-, notification- or key-related: `light_display` stays app-only, so assistants always see both
  measures.

## Screens (mockups decide the look; the style guide wins)

**Equipment sheet** (phone bottom sheet, PC side sheet): after Power, a folded **Level and schedule** section whose
closed summary is the current values ("20 % · 06:00–22:00") or "Not set". Light: Dim level (%, number + slider),
On at / Off at (two time fields; "Hours a day" becomes a read-only line). Fan: Speed [n] of [m]. Heater: Thermostat
set to (°C). Under Watts: a link **I measured it** opens Measured watts. Lines stay as today for every other kind.

**Equipment row** (room page, What affects it): sub-line adds only set parts; side shows used watts ("≈ 40 W").
A heater adds its latest probe reading ("Set 27 °C · 25.5 °C 2 h ago").

**Equipment page** (`/equipment/:id`, decided Q1): header (name, kind word, room, Edit), **Now** card (level, schedule,
setpoint, used watts, reach line from slice 1), **Readings** (heater: probe list with Log; light: the newest lux on
each thing it reaches, with Log light; hidden when empty), **This month** (its electricity). Phone: one column. PC:
two columns (Now and Readings left; This month and what it reaches right). Slice 3 adds Upkeep and Photos.

**Plant page:** the light line inside slice 1's "What affects it" card, under the light's row; tapping it opens
a small sheet with the last five readings and **Log light**. Nothing on plants without a reading.

**Log light sheet:** Lux (number, required), When (now), Note; target preset from where it was opened, with a
one-line switch to "the whole area" when the thing stands in one.

**Species edit:** per stage, inside the existing folded details: Lux from–to, DLI from–to (mol/day). Both always
show, whatever the Light setting says; the setting is for reading, not for editing data.

**Settings › General:** one **Light** row (segmented control: Lux, DLI, Both) beside the other display
preferences, hint "How light is shown. Readings are kept as lux." Phone and PC mockups with the other rows.

## Export, backup, restore
`env_readings` in `EXPORT_TABLES` after `equipment_periods` (its targets come first); `backup/data.ts` follows. New
columns travel with their tables. Restore test with readings, levels, schedule and measured watts. An older backup
restores with all new columns null: costs identical.

## Tests
- **Migration** on a populated database: every new column null, `equipment_period` count unchanged, costs over
  the last 90 days identical before and after.
- **Energy:** level halves cost from that day only; measured beats estimate; measured scales with a later level;
  old periods (`used_watts` null) cost as before; first level without watts refused; kind change clears fields.
- **Schedule:** hours from times, across midnight, refused when equal or half set.
- **Readings:** pairing rules, back-dating, delete; `data.lights` snapshot; target delete removes readings.
- **Settings:** `light_display` default, invalid value falls back to `lux`, patch recorded in Activity.
- **Plant light:** most specific newest wins; stale after 30 days; range from stage, override, fallback, none;
  DLI only with a reaching lit lamp; beside counts.
- **MCP:** `log_env_reading`, `get_series` hand readings, `delete_reading` elicitation (accepted and declined),
  equipment fields, tool list snapshot.
- **Export, backup, restore:** the new table and columns; an older backup.
- **Web:** the Light row; lux, DLI and both renderings, and the DLI fallback to lux; sheet section folded by default and per kind; the first-level question; rows; equipment page with and
  without readings; plant light line hidden without readings; species form.

## Spec updates (with the build)
04 data model (columns, `env_reading`, `used_watts`), the species profile fields and the `light_display` setting; 07 (gear state is never a
safety input); 08 (equipment page, Level and schedule section); CHANGELOG "Coming next"; built-in species files.

## Questions for the owner
Both answered 2026-12-10.
1. **An equipment page?** Rows open a small page (Now, Readings, This month; slice 3 adds Upkeep and Photos) with
   Edit on it, instead of opening the edit sheet straight away. One more tap to edit, but readings, upkeep and photos
   need a home. **Decided 2026-12-10: yes.**
2. **Species light range: lux only, or lux and DLI?** Lux is what a phone app measures and works on a windowsill;
   DLI needs lamp hours. Starting values from the backlog (seedling 15–25k lx, pepper/tomato 20–35k, monstera
   5–15k, cuttings 2–10k). **Decided 2026-12-10: both, optional; built-ins get lux everywhere and DLI for edible
   crops. Plus a setting for what the app shows (lux, DLI or both; default lux), see "Data model" and "Screens".**
