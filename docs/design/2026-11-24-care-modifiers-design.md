# Care modifiers: settling in, resting and display plants

> **Status:** Built · 2026-11-24 · the inventory-gaps work (released in 0.1.0) · Historical record: code and docs/spec are the source of truth.

Approved with mockups (a Design canvas, not in the repo).

Built as designed. Today shows the settling badge on the water task; on a system's spot map a settling plant's spot
gets a sage ring (a badge there would be clutter). Display plants are counted apart ("2 plants · 1 display").

Later (with soil sensors): while watering is softened or paused, a soil moisture reading should decide when to water
instead of the interval.

Three requests share one mechanism. A plant can be in a state that changes its care for a while: it is
**settling in** after a repot, division or a change of medium; it is **resting** (stage `dormant`); or it is a
**display** plant that is kept for looks and doesn't grow. Each state shows as a quiet badge and changes which
care tasks are made. This note covers the mechanism (§1), then each use (§2–§4), the API and MCP (§5) and what
stays out (§6).

## 1. The mechanism: care modifiers

A **care modifier** is a derived, read-only fact about a living plant:

```ts
type CareModifier = {
  kind: "settling" | "resting" | "display";
  /** Kinds whose interval tasks are not made while it holds. */
  pauses: CareKind[];            // settling, resting, display: ["fertilize"]
  /** Interval multiplier for watering (resting: 1.5). */
  water_factor?: number;
  /** A line under the water task: "Only when the top few cm are dry". */
  water_hint?: string;
  until?: string;                // settling: the day it ends
};
```

Modifiers are computed when tasks and care status are built (`collectTasks`, `scopeCare`); they are never stored.
Only the settling-in period has its own row (§2), because it has a start, an end and edits.

**Where a pause applies.** On the plant's own rules, and on the rules of its home (a soil pot system or a vessel)
while **any** living plant in that home has the pause. A pot with one recovering plant out of two still skips
feeding; the task list says why ("Feeding paused: Monstera 1 is settling in"). Hydro systems have no feeding rule
(nutrients go with the reservoir care), so modifiers don't touch them.

**What a pause does.** The paused kind's interval task isn't made, and its care status reads `paused` with the
reason and, when known, the day it resumes. Logging it by hand still works. When the pause ends the rule's clock
restarts from that day, so nothing is overdue at once.

**Badges.** One pill per modifier, calm sage (`badge-ok` colours): "Settling in · day 7/35", "Resting",
"Display". They show on plant rows (Plants, Room, system and vessel cards) and in the plant page header. Settling
in also shows on Today next to the plant's tasks. Tapping the settling pill opens its sheet (§2).

## 2. Settling in (after repot, division, cutting or a change of medium)

### Data
Table `plant_recovery`: `id`, `plant_id`, `started_at`, `ends_at`, `ended_at` (null unless ended by hand),
`reason` (`repot` | `division` | `cutting` | `medium_change` | `manual`), `maintenance_id` (the repot log that
started it, if any), `settled_logged` (bool). A plant has at most one open period (unique partial index on
`plant_id` where `ended_at is null`). A row is **active** when `started_at ≤ now < coalesce(ended_at, ends_at)`.

### Length
Species profiles get `recovery_days` (int, optional), e.g. Monstera 35, Ficus 28, peppers and tomatoes 10.
Without one: 21 days. A plant's care overrides can set it too (the existing per-plant override mechanism).

### Starts
- **A `repot` care log** on the plant, or on a soil pot that holds it (each living plant in the pot), at the
  log's time. Back-dated logs start back-dated periods (a repot on 18 Nov entered on 24 Nov shows "day 7").
- **A move to a different medium**: soil ↔ LECA/clay pebbles ↔ water ↔ rockwool. A site's medium comes from its
  system type (`soil_pot` → soil, `hydroculture` → LECA, `dwc` / `kratky` / `water_culture` → water); a vessel has
  its own `medium`. A move from or to "not placed", or between two homes with the same medium, starts nothing.
- **Adding a plant** with origin `division` (a "Settling in after the split" switch, on by default) or `cutting`
  (same switch, off by default). The period starts on the acquired date.
- **By hand** from the plant's More menu: "Settling in…".

If a period is already active, a new start **extends** it (the later end wins) and keeps the first start.

### Effects while active
- **Feeding paused** (`fertilize`), as in §1.
- **Watering**: the soil pot's learned watering rule keeps its cadence, but the task carries the hint "Only when
  the top few cm are dry" and doesn't turn overdue (it stays "due" at most, so nothing nags in red). Water culture
  and vessel `change_water` tasks are unchanged: fresh water helps.
- No other prompts exist today (there are no health-score prompts or "no new growth" warnings); if they come,
  they read the same modifier.

### Ends
- On its own at `ends_at`: the timeline shows "Settled in" at that time. The scheduler that runs the digest
  writes one `plant.recovery_end` activity entry (actor: system) the first time it sees the period over, and
  sets `settled_logged`.
- By hand: "End now" sets `ended_at` and logs `plant.recovery_end` (actor: whoever did it).
- **Extend**: "+7 days" (the sheet) or a new end date (MCP). Logs `plant.recovery_update`.
- Deleting the repot log that started a period that hasn't been edited removes the period too (same activity
  group as the `care.delete`).

### Also: "Repotted 7 d ago"
The plant page header shows the last `repot` (on the plant or its soil pot) as a muted chip, outside the period
too, up to a year back.

## 3. Resting (stage `dormant`)

No new data: a plant whose current stage is `dormant` gets the `resting` modifier. Feeding is paused and the
watering interval is stretched ×1.5 (learned or fixed, rounded to whole days; a species' `dormant` profile
`water_every_days` is used instead when it has one). The badge reads "Resting". Leaving the stage ends it. The
Stage sheet shows one line under Dormant: "Less water, no feeding until it leaves this stage."

The request also asks whether plants should rest on their own in winter. Not now: the grower sets the stage
when growth slows, and the badge makes it visible. A seasonal suggestion can come later.

## 4. Display plants

### Data
`plant.tracking`: `full` | `display`, default `full` (migration backfills `full`).

### Effects
- **Care**: the `display` modifier pauses `fertilize` and `water` on the plant and on any home where **every**
  living plant is display (a terrarium alone in a pot is never asked to be watered). Explicit reminders the
  grower sets on the plant or its vessel (`change_water` every 7 days, `check` every 30) still run.
- **UI**: no stage chip or Stage action, no Harvest action; journal, photos, health, move and care tiles stay.
  The plant row shows "Display" instead of the stage.
- **Counts**: left out of "N plants" counts on Places, rooms, systems and Today's header; still listed.
- **Switching**: More › "Track growth" (or "Display only") flips it; logged as a `plant.update` change of
  `tracking`.

## 4b. Lineage on the plant page (the `divided` end, already in the API)

- A child shows one muted line under its names: "From Parent A · bought 17 Nov, divided 18 Nov" (a link).
- A parent shows "Divided into 7 plants" (or "3 plants came from it" for cuttings) linking to the Plants list
  filtered by parent.
- Add plant: when origin is division or cutting, a "From plant" picker (living and ended plants of any species,
  search by name) and the settling-in switch.
- The End sheet lists Divided with the other endings; choosing it says "Then add the new plants with origin
  Division and pick this one as the parent."

## 5. API and MCP

- `PlantView` gains `tracking`, `recovery: { started_at, ends_at, day, days, reason } | null`, `modifiers:
  ("settling" | "resting" | "display")[]` and `last_repot: string | null`.
- `PlantInput` gains `tracking` and `settling_in?: boolean`; `PlantPatch` gains `tracking`.
- `POST /api/plants/:id/recovery` `{ action: "start" | "extend" | "end", days?, until?, at? }` (one route, one
  service function `setRecovery`); `CareStatus` gains `paused: { reason, until } | null` and `hint`.
- Activity: `plant.recovery_start`, `plant.recovery_update`, `plant.recovery_end` in `ACTIVITY_ACTIONS` and the
  coverage test.
- Timeline kinds `recovery_start` and `recovery_end` ("Settling in · after repot", "Settled in").
- MCP: `log_care kind=repot` starts it (the result says so); `get_plant` returns `recovery`, `modifiers`,
  `tracking`; `add_plants` and `update_plant` take `tracking` (and `settling_in` on add); a new
  `set_recovery` tool (`start` / `extend` / `end`).
- Migrations: `plant_recovery` (new table) and `plant.tracking` with a default; both safe on a populated database.

## 6. Out of scope

Automatic winter rest, health scores that react to modifiers, modifiers on hydro reservoir care, and a
per-plant "recovery" editor beyond start/extend/end.
