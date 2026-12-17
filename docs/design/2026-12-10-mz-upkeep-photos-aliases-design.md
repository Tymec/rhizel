# Tool upkeep, photos on vessels and equipment, the heated badge, aliases (MZ, slice 3)

> **Status:** Design · 2026-12-10 · MZ slice 3 of 3 · built 2026-12-17 on `feat/mz-upkeep`: server (2026-12-15: upkeep on equipment, equipment photos, Heated, aliases, assistant tools, backup and export), then assistant tools and the screens (Upkeep card, Log upkeep, Other names, Heated badge, equipment photos).

Builds on slice 1 (`2026-12-10-areas-design.md`: areas, reach, "What affects it") and slice 2
(`2026-12-10-gear-data-design.md`: gear state, `env_reading`, the equipment page). Four small items that each
close a gap the grower hits today:

- **Tool upkeep.** A pH pen needs calibrating every 2–4 weeks and its storage solution changing; an air stone needs
  cleaning; a lamp needs replacing. Care reminders only attach to systems, vessels and plants, so these live as
  notes or as reminders on an unrelated bucket.
- **Photos on vessels and equipment.** Vessel photos can be added in the app but show only in its history, and
  assistants can't add them; equipment can't have photos at all.
- **Heated badge.** Whether a tray sits on a heat mat is only visible by opening the mat.
- **Aliases.** "The small cutting in water in the study" finds nothing when its name is "Monstera 3"; an area
  called "Top shelf" can't also answer to "grow shelf". Decided 2026-12-10: on twelve kinds of thing (see
  "Aliases" below); not on wishlist items or care rules.

**Non-goals:** a calibration record for hand tools beyond a care log (node probes keep `calibration`, M5b);
use-by dates on opened bottles; photos on nodes and shelf products (later, same mechanism); badges for lights,
fans and pumps (the badge slot stays open for them, decided 2026-12-10); a "take it off heat" nudge; comparing germination heated vs unheated (the data is kept by cost
periods, the view is later); aliases shown anywhere but edit forms and search results; aliases on wishlist items and care rules (decided
2026-12-10: no).

**Anti-goals:** no reminder is created for anyone who didn't ask for one; no new tile, tab or setting; tool upkeep
never touches safety (06): a hand pH pen's calibration never satisfies or clears a node probe's `calibration_due`.

## What a new user sees (and doesn't)

| Screen | Added | Hidden until |
|---|---|---|
| Add equipment | one more kind chip, **Tool** | never (it is one chip among seven) |
| Equipment page (slice 2) | **Upkeep** section | the equipment is a tool, or a reminder exists (else an "Add reminder" link in the page's menu) |
| Equipment page | **Photos** strip | the first photo (Add photo sits in the page's menu) |
| Equipment row | the newest photo as its lead picture | a photo exists (else the kind icon, as today) |
| Today | upkeep tasks ("Calibrate · pH pen · Office") | a reminder is due |
| Vessel page | photo strip (as systems have) | the first photo |
| Vessel and system rows, vessel panels, batch page | a muted **Heated · 27 °C** badge (the only badge; decided 2026-12-10) | a heater reaches it |
| Edit forms (area, room, system, vessel, plant, equipment, rack, node, shelf product, seed packet, species, seed batch) | folded **Other names** | opened; never on cards or pages |
| Search (app and `find`) | "also called …" under a result | an alias matched |

## Approaches considered

### Upkeep on equipment
- **(picked) Equipment becomes a fourth scope for care rules, tasks and the care log** (`maintenance`,
  `care_rule`, `task`), limited to the kinds that make sense for gear: `calibrate`, `clean`, `check`, `custom`. One
  reminder engine, one Today list, one-tap done.
- Rejected: a separate upkeep table with its own due dates (a second reminder engine and a second Today section).
- Rejected: widening `manual_reading` and the reading-only paths too. Readings, adjust tasks and the offline
  readings stay on systems, vessels and plants (`CARE_SCOPES` unchanged); the wider list is `UPKEEP_SCOPES`.

### A tool kind
- **(picked) Add `tool` to equipment kinds** (pens, meters, scissors, a sprayer). A tool has `power = none` by
  default, no reach (it affects nothing, so it never shows in "What affects it"), no level or schedule. Existing
  equipment keeps its kind; the grower re-kinds an "other" by hand.
- Rejected: upkeep only for tools (a lamp or air stone needs it too) and auto-converting `other` + `none` (can't
  tell a pen from a timer).

### Heated
- **(picked) Worked out live** from slice 1's reach: an **active `heater` that reaches the thing by a pick or an
  area**. A `whole_room` heater warms the air, not a tray, so it shows no badge. No new kind, no stored flag.
- Rejected: a `heat_mat` kind (existing mats would need re-kinding by hand, and the reach rule already tells a mat
  from a room heater); a stored `heated` flag on vessels (drifts when the mat moves).

### Aliases
- **(picked) An `aliases text[]` column on each table that has them.** Views carry them, `find` already matches a
  list of names per candidate, export and delete need nothing extra.
- Rejected: one polymorphic `alias` table (orphan clean-up on every delete, a join on every list).

## Data model and migration

One forward-only migration (`00NN_upkeep_photos_aliases`, the next free number after slice 2). Only widened checks
and columns with a constant default: safe on a populated database, every existing row already passes. No backfill.

```
equipment.kind check:          + tool
maintenance.scope_type check:  + equipment          -- UPKEEP_SCOPES = CARE_SCOPES + equipment
care_rule.scope_type check:    + equipment
task.scope_type check:         + equipment
product_use.target_type check: + equipment          -- a buffer used while calibrating
photo.owner_type check:        + equipment          -- vessel is already allowed
area, location (room), system, vessel, plant, equipment:    -- decided 2026-12-10
rack, node, product (shelf), seed_packet, species, seed_batch:  -- confirmed 2026-12-10
  aliases text[] NOT NULL DEFAULT '{}'
  check cardinality(aliases) <= 10
```

- Kinds allowed on equipment scope (service check, 400 otherwise): `calibrate`, `clean`, `check`, `custom`
  (`EQUIPMENT_CARE_KINDS` in shared). `custom` carries its text ("Change KCl", "Replace lamp").
- `calibrate` data gains an optional `slope_pct` (0–150) for meters that show it; no migration (jsonb).
- **Which things get aliases.** Decided 2026-12-10: areas, rooms, systems, vessels, plants and equipment. Also (owner
  confirmed 2026-12-10): racks, sensor nodes, shelf products, seed packets, species and seed batches (the backlog row
  "Aliases / other names" lists them, and the same column and rules cover them). Wishlist items and care rules
  get none (decided 2026-12-10).  On `species` the column sits beside `data`, so a built-in sync never overwrites it.
- Aliases: trimmed, 1–40 characters, unique within one thing (case- and accent-insensitive), not equal to its own
  name. Not unique across things: two matches come back and the assistant asks, as `find` does with two "Bedroom"s.

## Behaviour rules

### Upkeep
- **Nothing by default.** No template rules for equipment. On a tool's page the empty Upkeep section offers three
  chips: **Calibrate every 14 days**, **Clean every 30 days**, **Other…** (one tap makes the rule; the interval is
  editable after). Other kinds get "Add reminder" in the page menu.
- Tasks come from rules as for other scopes, for **active** equipment only. Today shows them with the equipment's
  name and room; done, snooze and skip work as everywhere. `calibrate` and `clean` are one-tap kinds already.
- Logging: from the task, or **Log** on the Upkeep section (kind chips, note, optional slope, optional product
  uses). A product use on equipment counts its cost on the equipment's room (the engine's equipment landing goes to
  the room, as energy with no reach does).
- **Retire** keeps rules and history, stops tasks; **restore** resumes them with the clock where it was (as a
  retired system does). **Delete** (asks once, elicitation over MCP) removes its rules, open tasks, care log,
  readings and photos, and the question names how many of each.
- The care log on equipment joins the offline queue like any care log (the scope list there widens to
  `UPKEEP_SCOPES`); readings do not.

### Photos
- Vessels: the vessel page gets the system page's photo strip (latest 8, Add photo); the newest photo fills the
  vessel's existing picture slots where it has one (Spaces panels), else nothing changes.
- Equipment: owner type `equipment`; the equipment page's Photos strip; its row shows the newest thumbnail as the
  lead picture. Photos follow the equipment's delete (files too).
- Captions and deletes stay in the app; assistants add only (as today).

### Heated
- A vessel or system is heated when an active heater reaches it by a pick or an area; a batch by its vessel; a
  plant by its vessel or system, or its own pick. Beside tags are for lights only and don't apply.
- The badge: flame icon + "Heated", plus the setpoint when set ("Heated · 27 °C"). Monochrome and muted, under
  the title (style guide §4.2: badges wrap under the subtitle, titles never truncate). Built as an equipment badge
  slot that can take other kinds later (decided 2026-12-10: Heated only now). Retired heaters never show.
- One query per list (`heatedBy(targets[])` over `reachOf`), no per-row calls.

### Aliases
- `find` adds aliases to each candidate's names; a match won through an alias returns `matched: "<alias>"`. The
  app search (client-side over the cached lists) does the same, and the result shows "also called <alias>" muted.
- Shown only in the edit form's folded **Other names** (chip input) and in search results.

## API
- Equipment: `kind: tool`; `EquipmentView` adds `upkeep: { rules, next_due, last } | null`, `photo_thumb`.
- Care routes (`/api/care/*`, rules, tasks, logs, timeline) accept `scope_type: equipment` where the kind is an
  equipment kind; `/api/equipment/:id` (slice 2) adds the upkeep rules, recent log and photos.
- Photos: `owner_type: equipment` on upload and list.
- `VesselView`, `SystemView`, `BatchView`: `heated: { equipment_id, name, setpoint_c, probe_c, probe_time } | null`.
- Views of the aliased kinds carry `aliases`; their create and patch schemas accept it (replaces the list).
- Activity: upkeep entries as care entries with the equipment as target; `aliases` changes recorded on the item's
  update. The activity coverage test grows with them.

## MCP (same slice)
- **Changed:**
  - `add_care_rule`, `update_care_rule`, `log_care`, `get_care`, `whats_due`, `complete_task`, `skip_task`,
    `snooze_task`, `delete_care_log` (elicitation as today): `scope_type: equipment` for upkeep kinds, said in the
    descriptions.
  - `add_equipment`/`update_equipment`: `kind: tool`, `aliases`; `list_equipment`: `upkeep`, `aliases`.
  - `add_photo`: `vessel_id`, `equipment_id` (still exactly one id).
  - `get_vessel`, `get_plant`, `list_places`: `heated`.
  - `find`: `matched` when an alias matched; create and update tools of the aliased kinds take `aliases`.
- **New:** none. Destructive ones (`delete_equipment`, `delete_care_log`) keep their elicitation and name what goes.
- Nothing settings-, notification- or key-related.

## Screens (mockups decide the look; the style guide wins)

**Equipment page** (slice 2), two new sections, both after **Now**: **Upkeep** (rules as rows "Calibrate · every
14 days · due Fri", last done, **Log**; empty-state chips only for tools) and **Photos** (strip). PC: Upkeep left
under Now, Photos right. Phone: Now, Upkeep, Readings, Photos, This month.

**Add equipment:** a **Tool** chip; choosing it hides Power, Level and schedule, and What it reaches, so the sheet
is name, kind, room, notes.

**Today:** upkeep tasks in the usual list, grouped with their room like other tasks.

**Vessel page:** the photo strip. **Propagate › Vessels, room rows, vessel and batch pages:** the Heated badge.

**Edit forms** (area, room, system, vessel, plant, equipment; rack, node, shelf product,
seed packet, species, seed batch): **Other names**, folded, closed summary "2 other names" or nothing.

## Export, backup, restore
No new tables: the new columns travel with theirs, upkeep rows are in `maintenance`, `care_rules`, `tasks`,
equipment photos in `photos` (files in the photos folder, as today). The restore test adds an equipment rule, log,
photo and aliases. An older backup restores with empty aliases and no equipment upkeep.

## Tests
- **Migration** on a populated database: every check widened, all existing rows pass, aliases `{}`.
- **Upkeep:** rule on equipment, refused kinds (`water`, `reading`), tasks only while active, retire/restore,
  delete removes rules/tasks/logs/photos/readings and says counts; a product use on equipment lands on its room;
  a hand pen calibration leaves node `calibration_due` untouched; offline queue accepts an equipment care log.
- **Tool kind:** no reach, refused serves and `whole_room`, never in "What affects it".
- **Heated:** pick, area, batch via vessel, plant via vessel/system; whole-room heater and retired heater show
  nothing; setpoint shown; one query per list.
- **Photos:** equipment upload/list/delete-with-owner; vessel strip; `add_photo` with `vessel_id`/`equipment_id`.
- **Aliases:** every aliased table has the column and the check; limits, duplicates, own name refused, `find` match through an alias returns `matched`, app search.
- **MCP:** care tools with `equipment`, `delete_care_log` elicitation (accepted and declined), tool list snapshot.
- **Export, backup, restore:** as above. **Web:** Tool chip hides sections; Upkeep empty chips; Today task; badge
  wraps on a 390 px phone; Other names folded.

## Spec updates (with the build)
Done 2026-12-17: 04 data model (checks, `aliases` on the tables above) and §4a (equipment upkeep scope and kinds); 07 (hand tools are not safety
calibration); 08 (Upkeep section, equipment badge, Other names) with the screens; CHANGELOG "Coming next".

## Questions for the owner
Both answered 2026-12-10.
1. **Aliases on which things?** The backlog lists every named thing (plants, systems, rooms, racks, vessels,
   equipment, products, nodes, packets, species, areas). **Decided 2026-12-10: areas, rooms, systems, vessels,
   plants and equipment; plus racks, sensor nodes, shelf products, seed packets, species and seed batches
   (all confirmed by the owner). Not wishlist items or care rules.**
2. **Badges:** only Heated now, or also the 2026-11-29 idea of a small icon for every kind of gear reaching a thing
   (sun, fan, droplet; max 3)? **Decided 2026-12-10: Heated only**, in a badge slot that can take the others later.
