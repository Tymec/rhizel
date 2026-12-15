# Areas in rooms, equipment scope and vessel contents (MZ, slice 1)

> **Status:** Built · 2026-12-10 · MZ slice 1 of 3 · server, MCP and web built (released in 0.6.0); the screens below are what shipped.

MZ ([roadmap](../spec/05-roadmap.md)) ships in three slices:

1. **This one:** areas in rooms, equipment scope (whole room, areas, hand-picked things; under/beside for
   lights), what affects a plant, vessel contents over MCP, the Propagate › Vessels layout.
2. Gear as data (dim level, schedule, fan level, heat-mat setpoint, measured watts) and light readings.
3. Tool upkeep, photos on vessels and equipment, the heat-mat badge on gear cards, aliases.

Builds on Gear (`2026-11-26-gear-design.md`) and Costs (`2026-11-26-costs-design.md`).

## Why

A room is often several spots: a windowsill, a shelf under a lamp, the floor by the radiator. Today a lamp is
set per system, vessel or plant, so a shelf of six trays means ticking six boxes, and a tray moved to the
windowsill keeps "its" lamp until someone unticks it. A standing fan that moves air for the whole room has an empty
"serves" list, so nothing shows it affects any plant. And an assistant can't answer "what's in the second tray?"
without five calls, because there is no vessel read tool.

**Goals:**
- **Areas:** optional named spots in a room (a kind and a name) that hold systems and vessels. A plant is in the
  area of its system or vessel. The room page groups by area; things without one sit in the room as
  today.
- **Moving:** change one item's area from its edit sheet, or select several on the room page and move them at once.
- **Equipment scope:** the whole room, or any mix of areas and hand-picked systems, vessels and plants. A lamp set
  on an area reaches whatever stands there now, and follows moves.
- **Under / beside** for lights: a tag on what a light reaches, "under" by default, only exceptions marked.
- **What affects it** on plant, system and vessel pages; **what it reaches** on the device.
- **Vessel contents for assistants:** `get_vessel`, contents in `find`, `log_care` on a batch or several vessels.
- **Propagate › Vessels** grouped by room and area, one column, no `.masonry` (style guide §5.1).

**Non-goals:**
- Areas as a navigation level, a page of their own, or nested areas.
- A position or size for areas (the 3D view, M6, adds columns then).
- Moving an area to another room. Areas have no archive: they hold no history of their own.
- Light levels, dimming, lux (slice 2). Under/beside is a hint until lux readings replace it.
- The Costs page filtered to one place (deferred, see "Costs per-place filter").
- A rack scope for equipment; the multi-jar node (moved out of MZ).

**Anti-goals:**
- **Rewriting the past.** Moving a tray into an area, retiring a system, deleting an area or changing a lamp's scope
  never changes an earlier day's cost.
- **Busier rooms.** A room with no areas looks exactly as it does today. An area shows its own name, not a path.
- **More taps to log.** Nothing new is required anywhere; area and scope are optional.

## Decided with the owner (not reopened here)

Three slices as above. The roadmap's "zone" is an **area** in the app and the code: optional, in one room, a kind
and a free name, not nested, not a navigation level. Areas hold systems and vessels; a plant follows its
system/vessel. Bulk move from the room page and single-item move both ship. Scope is the whole room or any mix of
areas and picked systems, vessels and plants; a lamp on an area follows moves. Under/beside is for lights only,
default under, shown on the lamp's list and the plant page, and never changes cost splitting. Energy still splits
evenly over what the device reached that day; scope changes never rewrite past costs. A whole-room device stays a
room cost but shows under "what affects this" for everything in the room. MCP ships in the same slice; destructive
tools ask through elicitation. 3D position waits for M6.

## Approaches considered

### Where membership lives
- **(picked) `area_id` on `system` and `vessel`.** One area per item, like `rack_id`. A plant's area is derived
  from its open placement, so plant moves need no extra writes.
- Rejected: a join table (an item in several areas makes no physical sense) and `area_id` on plants (it would
  drift from the plant's system or vessel).

### How a device's reach is worked out, and how cost history keeps it
The grower stores a **scope**: `whole_room`, or `equipment_serves` rows that may now also name an area. What the
device **reaches** on a given day is the expansion of that scope.

- **(picked) Store the scope, expand it into the period on every change.** `equipment_period.serves` (Costs'
  snapshot) holds the *expanded* list of systems, vessels and plants, never an area. Whenever something that
  changes an expansion happens (an item moves in or out of an area, is retired or archived, changes room, an area
  is deleted, the scope itself changes), the server re-syncs the periods of the affected equipment. Periods are
  never edited, so the past stays as it was. The costs engine doesn't change: it already splits a day over the
  period's serves and passes system/vessel shares on to the plants placed there that day.
- Rejected: **resolve on read with a membership history** (an `area_member` table with `valid_from`/`valid_to`,
  like `placement`, and the engine expanding areas per day). More general (it would allow money per area), but it
  adds a history table, engine changes and the same number of write hooks. It can still be added later, forward
  only, without touching stored periods.
- Rejected: **expand into `equipment_serves` on save** (the area is only a "tick all" shortcut). Simple, but the
  lamp would not follow moves, which the owner asked for.

### Whole room
- **(picked) A `whole_room` flag on equipment.** Its period serves stay empty, so it remains a room cost exactly as
  "serves nothing" is today; the flag only lets "what affects this" show it everywhere in the room, and lets a
  device that simply isn't set up yet (empty, not whole room) show nowhere.
- `whole_room` and picks don't mix: saving both is refused (400); setting `whole_room` clears the picks, and saving
  picks without it turns `whole_room` off.
- Rejected: treating empty serves as whole room (an unset pump would "affect" every plant) and a `room` serves row
  (it would need rewriting on every room move).

### Racks and areas
- **(picked) Independent.** A rack is the frame and its safety bus; an area is where things stand. A system has a
  rack, an area, both or neither; a rack's tiers can each be an area of kind shelf. Nothing links a rack to an area.
- Rejected: `area.rack_id` (a tier belonging to a rack: nesting by another name, and rack moves would have to carry
  areas across rooms) and a rack scope for equipment (not in the owner's scope list; the picker has no "whole rack"
  shortcut either: make the tier an area to follow it).

### Under / beside
- **(picked) A table of exceptions, `light_beside`.** A row means "this light's thing sits beside it"; no row means
  under. It can tag anything the light reaches, including things reached only through an area or the whole room,
  which a column on `equipment_serves` couldn't.

### `log_care` on a batch
- **(picked) A batch resolves to its vessel.** Care scopes stay `system | vessel | plant`; watering "the basil
  batch" waters its tray. Rejected: batch as a care scope (care rules, tasks, readings and the offline queue are all
  keyed on the three scopes).

### Costs per-place filter
- **Deferred (not small).** A room filter on the Costs page means splitting purchases and shares by room per line,
  and an area filter needs area membership over time, which this design deliberately doesn't keep. "See in Costs"
  stays unfiltered. A room and system filter (no areas) moves to MK; an area filter needs a membership history.

## Data model and migration

One forward-only migration (`00NN_areas`, the next free number when the branch is rebased; another branch may land
one first). Only a new table, nullable columns, a flag with a backfill and a widened check: safe on a populated
database.

```
area(id, location_id → location NOT NULL, name text NOT NULL, kind text NOT NULL DEFAULT 'other',
     sort int NOT NULL DEFAULT 0, created_at)
  kind: shelf | table | windowsill | floor | other            -- AREA_KINDS in packages/shared/src/places.ts
  unique (location_id, lower(name)); unique (id, location_id) for the composite keys below
  index (location_id, sort)

system.area_id uuid NULL;  vessel.area_id uuid NULL
  FOREIGN KEY (area_id, location_id) REFERENCES area (id, location_id)   -- MATCH SIMPLE: null area skips it
  index on each area_id

equipment.whole_room boolean NOT NULL DEFAULT false
  backfill: true for fans (kind 'fan') with no equipment_serves rows; other empty ones stay unset

equipment_serves.target_type: system | vessel | plant | area         -- check widened (SCOPE_TARGETS; periods and
                                                                     -- light_beside keep SERVE_TARGETS, no area)

light_beside(equipment_id → equipment ON DELETE CASCADE, target_type: system | vessel | plant, target_id)
  PK (all three); index (target_type, target_id)
```

- The composite key makes "an item's area is in its room" a database rule, not only a service check: any write that
  changes a system's or vessel's room must clear or replace `area_id` in the same statement.
- `sort`: new areas get the room's max + 1, so they list in creation order. No reorder control in this slice.
- Names are trimmed, 1 to 60 characters. An area serve must name an area in the equipment's room (400 otherwise,
  like the other serve checks).
- **No period rewrite.** The backfill doesn't touch `equipment_period`; a whole-room device's latest period already
  has empty serves, so the next sync sees no change.
- **Export and backup:** `areas` right after `rooms` in `EXPORT_TABLES` (systems and vessels point at it),
  `light_beside` after `equipment_serves`; both flow into `backup/data.ts`. Restore test covers both. **Restoring an
  older backup** (no `whole_room` column) replays the later migrations after its data loads, so this migration's
  backfill runs on it and a room fan stays a room fan. Other kinds with nothing ticked are left for the grower to set.
- Shared types: `AreaView { id, location_id, name, kind, sort, systems, vessels, plants }` (counts);
  `SystemView`, `VesselView` and `PlantPlacement` gain `area_id` and `area_name`; `EquipmentView` gains
  `whole_room`, `serves` with `type: "area"`, `beside: {type, id}[]` and `reaches` (below).

## Behaviour rules

### Reach (one function, `reachOf(tx, equipment)`, used by periods and views)
- `whole_room` → reaches everything in its room; **period serves = `[]`** (a room cost, as today).
- Otherwise the union, deduplicated, of: picked systems, vessels and plants as stored, plus for each picked area its
  systems that aren't retired and its vessels that are active **now**. Areas never appear in a period.
- Picked items that went stale (a retired system, an ended plant) stay until the grower unticks them, as today;
  area members that are retired or archived drop out by themselves.
- A plant picked on its own and also inside a reached system is split as two targets, as today; the picker avoids
  it by not offering plants whose system or vessel is already covered.
- The engine's fallback for equipment with no periods (rows made outside the services) uses `reachOf`, so it never
  sees an `area` landing.

### When periods re-sync
`syncPeriods` (gear/equipment.ts) grows into `reachChanged(tx, { areas?, systems?, vessels?, plants? })`: find
equipment whose scope touches any of them (directly or through their area), then sync each one's period. A move
passes the item **and both its old and new area**. Whole-room devices never need it (their period serves stay
empty). It is called, in the same transaction, from:
- system: create with an area, area change, room change, retire; vessel: create with an area, area change, room
  change, archive and un-archive;
- bulk move; area delete; rack move (its systems leave their area);
- plant move to another room (below); equipment create, update, retire, restore (as now).
A test sweeps each call site: move the thing, check yesterday's cost is unchanged and today's differs. As with every
period, the last change on a local day decides that whole day (a tray moved under the lamp at 18:00 shares that
day's light).

### Moving
- **Single item:** the system and vessel edit sheets have an **Area** field (the room's areas, "No area", "New
  area…"). Changing the room clears the area unless one in the new room is picked.
- **Bulk:** `POST /api/areas/move { area_id | null, items: [{ type: system | vessel, id }] }`, 1 to 100 items, all
  or nothing. With an area, every item must already be in its room (moving rooms stays per item). One activity
  entry ("Moved 3 things to Top shelf").
- **Plants** have no area to set; they follow their system or vessel. Moving a plant changes its area implicitly.
- **A rack moved to another room** takes its systems along and clears their areas (the areas stay in the old room).
  Its equipment moves too (as now); see "An area scope that can't stay" for its area picks.
- **A plant moved to another room** is dropped from the picks of equipment left in the old room (today it stays,
  which would show a lamp two rooms away under "what affects it"), also when it goes along with its system, vessel or
  rack. Moves inside a room keep picks, and so does taking a plant out (no placement): it may come back. This is the
  one change to existing gear behaviour.

### An area scope that can't stay
When an area leaves a device's scope for any reason other than the grower unticking it (the area is deleted, the
device moves rooms, its rack moves rooms), the area is **replaced by picks of its current members that are valid
for the device** (same room, live). So deleting "Top shelf" leaves its lamp still lighting the same trays, and costs
carry on unchanged. Members in another room are dropped, as picks crossing rooms are today. A whole-room device that
moves rooms simply reaches its new room. The members are read **before** anything clears their `area_id` (the area
delete, the rack's systems leaving their areas), in the same transaction, so the conversion sees what the area held.

### Deleting an area
Allowed with things in it (asks once). Its systems and vessels, retired and archived ones too, get `area_id = null`
and stay in the room; scopes are converted as above; `light_beside` rows are untouched (they name things, not
areas). Activity `area.delete` names the area and how many things it held. **Deleting a room** (only allowed once
it has no racks, systems or vessels) takes its areas with it, which by then are empty.

### Retiring, archiving, ending
- A retired system or archived vessel keeps its `area_id` (un-archiving puts it back on its shelf) but drops out of
  area reach and dims in its group on the room page, as today.
- Retired equipment affects nothing and reaches nothing; its history stays in its periods.
- An ended plant has no area (no open placement) and no "what affects it" card. Its cost history is untouched.

### Under / beside
- Lights only (`kind = light`). A tag is valid for a system, vessel or plant the light reaches now: picked, in a
  picked area, inside a reached system/vessel (a plant), or anywhere in the room for a whole-room light.
- Saved with the equipment (`beside` on create and update). Tags for things it no longer reaches are ignored on
  read and dropped the next time the device is saved. Changing the kind away from light deletes its tags.
- A plant's position: its own tag if any, else its system's or vessel's, else under. Not part of any period.

### What affects it, what it reaches (live, today)
`GET /api/affects?type=plant|system|vessel|batch&id` returns the active equipment in the thing's room that reaches
it: `[{ equipment, via: plant | system | vessel | area | room, via_name, position?: under | beside }]`, one entry
per device with the most specific `via` (picked plant beats its system, which beats its area, which beats the whole
room). A batch answers for its vessel. The device's `reaches` is
`{ whole_room, counts: { systems, vessels, plants }, areas: [{ id, name, items }], items }`, where `items` are
`{ type, id, name, beside }` (picked ones at the top level, area members under their area; empty lists for a
whole-room device).

### Offline
Area writes, moves and equipment changes need a connection, like every place and gear write today; none join the
offline queue.

## Screens

What shipped, phone and PC (the style guide, [08](../spec/08-ui-style-guide.md), has the rules).

### Room page
- **No areas:** unchanged (racks, Free-standing, Vessels; Money and Equipment on the right on PC; same order on
  phone). The header changes only in that one **+ Add** menu replaces "Add rack" and the "+ Add system" buttons on
  headings. Its `⋯` menu holds just **Edit room**, so any room can be renamed.
- **With areas:** the left column is one section per area in `sort` order: `.section-h` with the kind icon, the
  name, a muted count and an "Edit" link-button, then one list card of its systems and vessels (a system row's
  sub-line adds its rack). **Not in an area** comes last, only when it has items. Racks are a plain **Racks** list
  card (name and system count; a rack has no page, so no chevron). PC: right column `Equipment`, `Money`, `Racks`.
  Phone: the groups first, then `About this room` with Equipment, Money and Racks as three folded cards.
- **No filter chips and no `?area=`.** Each area section has `id="area-<id>"`; a link to
  `/places/<room>#area-<id>` scrolls to it (the Activity page links area entries that way).
- **Header:** `⋯` on every room (Move things to an area, only on a room with areas; Edit room) and one **+ Add** menu (Area,
  System, Vessel, Rack, Equipment). Both menus are action lists in a sheet: a bottom sheet on phone, a centred dialog
  on PC. No anchored dropdown.
- **Select mode** (`⋯ › Move things to an area`): system and vessel rows get checkboxes and lose the chevron;
  each heading's "Edit" becomes "Select all"; the header buttons step aside; a pinned bar shows "3 selected",
  Cancel and **Move** (phone: above the bottom nav; PC: the bottom of the content pane). Move opens a sheet with
  the room's areas, "No area" and "New area…", and needs a connection.
- **Edit room** (rename) is in the `⋯` menu. **Area sheet** (add and edit): Name *, Kind as five tiles with their
  icons (Shelf, Table, Windowsill, Floor, Other; Shelf preselected). Edit adds **Delete area**, which asks in place:
  "Its 4 things stay in Bedroom. Lights set on it keep lighting them."

### Equipment sheet
- Five fields first: Name, What it is, Watts, Hours per day, **What it reaches**. Reach is a two-way switch, **The
  whole room** / **Picked places**. Picked lists the room's areas as checkboxes ("follows what stands there"), then
  a folded **Single pots and trays** for hand-picked systems, vessels and plants (the ones inside a ticked area show
  ticked and disabled). A stale pick stays listed, marked, so it can be unticked. **Whole rack is cut**: make the
  tier an area to follow it.
- Everything else sits under one **More** fold: for a light, **Beside it, not under** (what it reaches, each with a
  checkbox), then room, rack, power, price, date and notes.
- The Equipment row's second line says the reach in the same words: "Light · 45 W · 16 h/day · Top shelf · 1 beside"
  or "Whole room".

### Plant, system and vessel pages
- **What affects it:** a list card on all three. Rows: the device's name, a sub-line "Light · 45 W · Grow shelf"
  (kind, watts, then the place it reaches this through, which is "Whole room" for a room-wide device), and a plain
  **Beside** badge when it is. It replaces "Equipment serving it" and keeps "Add equipment" (pre-ticks the system or
  vessel). Hidden when empty and on ended plants.
- **Vessel page:** one **What's in it** card (seed batches, then plants) with a calm empty state and **New batch**;
  on phone a `⋯` menu holds Edit, Photo and Archive, on PC the header keeps Photo, Edit, Archive and New batch.
  Layout `What's in it + Care + Reminders ↔ What affects it + Money + History`.
- **Plant page:** a jar-held plant (or one in a single-plant system) gets a one-row **Where it sits** card with Move;
  **What affects it** follows it. Placement lines and the vessel and system sub-lines name the area
  ("Cube tray · Rockwool · Top shelf").

### Propagate › Vessels
One centred column (style guide §5.1; Propagate's 1120 px, which the Vessels tab keeps). Vessel panels ordered room →
area (`sort`) → name, each run under a group label in the label style ("BEDROOM · TOP SHELF", or just the room when
not in an area). A panel is the vessel's name, one meta line ("Cube tray · Rockwool · 2 plants"), its seed batches
as flat rows with the sprouted bar, and one care pill; **New batch** and **Add vessel** are one **+ Add** menu.
Archived vessels go last in a card-framed **Archived (n)** disclosure, folded.

### Spaces › Rooms
Unchanged, except the room's count line adds areas ("2 areas · 5 systems · 3 vessels") when there are any.

## Server

- `server/src/places/areas.ts`: list (by room, with counts), create, patch (name, kind), delete, move; routes
  `/api/areas`, `/api/areas/:id`, `/api/areas/move`. Zod schemas in `packages/shared/src/places.ts`.
- System and vessel create/patch accept `area_id`; their views carry `area_id`, `area_name`.
- `gear/equipment.ts`: `whole_room`, area serves, `beside`, `reachOf`, `reachChanged`, the conversion rule;
  `listEquipment`'s target filter becomes "reaching this", backed by the same code as `/api/affects`.
- Activity: `area.create`, `area.update`, `area.delete`, `area.move`; system/vessel updates record an area change;
  `equipment.update` records `whole_room` and `beside` changes. The activity coverage test grows with them.

## MCP (same slice)

- **New, read:** `get_vessel(id)`: room, area, kind, medium, status; active seed batches (species common name,
  cultivar, sown date, sown count, latest sprouted/alive, remaining, first sprout) and up to five recently done
  ones; plants in it (name, species, stage); `affected_by`; care status (last care per kind, what is due) and
  recent care, the same shape `get_plant` uses.
- **New, write:** `create_area`, `update_area`, `move_to_area` (systems and vessels, or `null`); `delete_area`
  asks through elicitation and says what it held and which equipment picks it converts.
- **Changed:**
  - `find`: kind `area` (where = its room); vessel matches gain a short `contents` line ("Basil 'Genovese' sown 2
    Dec, 14 up · 2 plants"); plant, system and vessel matches add their area to `where`.
  - `list_places`: each room lists its areas (id, name, kind) with their systems and vessels; things with no area
    as now.
  - `get_plant`, `get_system`: `affected_by` (equipment, via, position).
  - `list_equipment`: `whole_room`, `reaches`, `beside`; filtering by a target returns what reaches it.
  - `add_equipment`, `update_equipment`: `whole_room`, `serves` with `area`, `beside`.
  - `create_system`, `update_system`, `create_vessel`, `update_vessel`: `area_id`.
  - `log_care`: besides `scope_id`, either `scope_ids` (2 to 50 of the same `scope_type`) or `batch_ids` (1 to 50,
    no `scope_type`; each resolves to its vessel). Every target is resolved first, then deduplicated on the scope it
    lands on: two batches in one tray, or two plants whose top-up goes to one system, make one entry. One entry per
    remaining target, one transaction and one activity group, all or nothing; `uses` is refused when more than one
    target remains. A single target keeps the old response; several return `{ entries }`.

## Tests

- **Migration** on a populated database: fans without serves become `whole_room`; other kinds without serves, and
  anything with serves, stay not;
  `equipment_period` row count unchanged; all `area_id` null.
- **Areas:** create, rename (unique per room, case-insensitive), kinds; an item's area must be in its room (400, and
  the composite key refuses a raw write); room change clears it; rack move clears its systems' areas.
- **Bulk move:** all or nothing, refuses items from another room, one activity entry.
- **Cost history** (engine + service): a lamp on an area; a vessel moves in on day D → days before D unchanged,
  from D it shares; retire a system in the area; delete the area (costs identical across the day, scope now
  picks); move the lamp to another room; whole room stays a room cost; beside tags change no money.
- **Plant moved to another room** drops old-room picks; inside a room keeps them.
- **Affects:** most specific `via` wins, whole room shows everywhere in the room, retired equipment never shows,
  beside resolution (plant tag beats container tag), stale tags ignored then dropped on save, kind change clears.
- **MCP:** `get_vessel`; `find` area and vessel contents; `log_care` with `scope_ids` and `batch_ids` (atomic, uses
  refused); `move_to_area`; `delete_area` elicitation accepted and declined; equipment tools with areas, whole
  room and beside; the tool list snapshot.
- **Export, backup, restore:** both new tables; restoring an older backup backfills `whole_room`.
- **Web:** room page with and without areas, select and move; area sheet and delete; the equipment reach
  picker; What affects it on plant, system and vessel; Vessels tab grouped, no `.masonry`.

## Spec updates (with the build)

07 §0 and §1 (Area; done with this doc), 04 data model (`area`, `light_beside`, the new columns), 08 §5.2 (Room with
areas, Plant and Vessel pairings with What affects it) and a short "Areas on the room page" pattern, 05 roadmap
(done with this doc), CHANGELOG "Coming next".

## Left to the builder

- ~~Icons per area kind~~ answered: one icon each for shelf, table, windowsill, floor, other and none, in the existing
  icon set. ~~The phone header~~ answered: `⋯` and one **+ Add**. There are no chips, so no threshold.
- Every call site of `reachChanged`: grep every write of `system.location_id`, `system.area_id`, `system.status`,
  `vessel.location_id`, `vessel.area_id`, `vessel.status` and placement changes; the sweep test guards it.
- Wording of activity lines, the `find` contents line and the delete question.
- Whether the app search lists areas (opening the room at the area's anchor); nice to have.
