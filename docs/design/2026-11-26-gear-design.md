# Gear: equipment, the shelf and what you used

> **Status:** Built · 2026-11-26 · gear, before costs (MF); migration `0019_gear` · Historical record: code and docs/spec are the source of truth.

Approved with the phone + PC mockups. Places was renamed Spaces in 0.4.0 (the route stays `/places`).

## Why

Costs (roadmap MF) needs things to put money on that the app doesn't know about yet: the lamps, pumps and fans
that use power, and the bottles and bags that get used up. This milestone adds them **with no money anywhere**,
so Costs can add prices on top without changing the shapes underneath.

It is useful on its own too: one place to see what's on the shelf and roughly how much is left, a dose
calculator for reservoir changes, and a record of what went into each system.

**Goals:**
- **Equipment** per room: lights, pumps, air pumps, fans, heaters, other. Watts, hours per day, how its power is
  counted, which rack it's on and **what it serves** (one or more systems, vessels or plants).
- **The shelf**: the grower's products, each with a role, a container size, an optional dose per litre (and per
  stage), notes, and a rough **% left**.
- **"What you used"**: an optional list of products and amounts on the logs that already exist (care logs, health
  treatments, new system setup, sowing). On a reservoir change the amounts are **prefilled** from dose × litres.
- Assistants (MCP) can do everything here that the grower can.

**Non-goals:**
- Prices, purchases, receipts, splits, energy cost, currency, the Costs page (MF does them).
- Light groups, smart plugs, metered power, schedules (M3). `power = metered` is allowed and stored, nothing more.
- One-off items (pots, coco poles, wire, zip ties). Costs makes them purchases.
- Counting unopened spare bottles.

**Anti-goals:**
- **A stock tracker.** % left is a rough guess, never exact, never a warning, never a reminder, never required.
- **Logging that gets slower.** One-tap kinds stay one tap. Every usage field is optional and skippable.
- Usage amounts in awkward units ("0.04 l of Part A").
- Losing history: finishing a bottle or retiring equipment keeps everything that pointed at it.

## Decided with the owner (not reopened here)

Roles, the role list and where each shows up, % left as information only, one usage mechanism for liquids and
solids, the dose calculator, pH down / sanitiser typed as you go, no Part A / B role, light groups and plugs
wait for M3, no price fields. The table below is the owner's.

| Role | Examples | Where it's offered |
|---|---|---|
| Nutrient | Part A, Part B, Flora Gro/Micro/Bloom | reservoir change, top up, fertilize, change water: **prefilled** from dose × litres |
| Supplement | Cal-Mag, silica, root booster | same places, only once picked |
| pH down / pH up | phosphoric acid, KOH | pH adjust, typed |
| Sanitiser | HOCl, H₂O₂ | clean, reservoir change, typed |
| Pest & disease | neem, BT, sulphur | treat (care kind) and health treatments |
| Growing medium | clay pebbles, perlite, soil, coco, rockwool | new system setup, repot, sowing |
| Other | anything | everywhere, only when picked |

## Approaches considered (brainstorm 2026-11-26)

### Where the shelf lives
- **(picked) A Shelf tab in Places: Rooms | Shelf.** Places is where physical things live; the tab reuses the
  Propagate tab pattern (`?tab=shelf`) and the header add button. The nav keeps its five items.
- Rejected: a Settings section (buried; products are grower data, not settings) and a sixth nav item (more nav
  for a screen opened now and then; most product use happens from the log sheets anyway).

### Editing equipment
- **(picked) Edit sheet from two places.** The Room page gets an **Equipment** card listing everything in the
  room, with an Add button. The System page (and the Vessel page) gets a small **Equipment** card with what
  serves it; adding from there pre-ticks that system. Both open the same sheet.
- Rejected: an equipment list of its own in the nav or in Settings (equipment is always somewhere; the room is
  where you look for it).

### Several containers of one product
- **(picked) One product, a container row each time you open a new one.** "Opened a new one" records the size
  and the date; % left counts only what was used from the open container. History stays on the product.
  Costs can later put a price on each container (a new 5 l bottle may cost more than the last).
- Rejected: one product row per bottle (the dose and history would split across copies) and counting spares
  (a stock tracker, an anti-goal).

### Usage on one-tap kinds
- Fertilize, clean, change water, repot and treat save on one tap with no sheet (UI design §5).
- **(picked) The "Logged" toast gets a second action: "What you used".** It opens the usage sheet, prefilled.
  The same sheet opens from the entry in the system's / plant's history, so the toast going away loses nothing.
- Rejected: turning those kinds into sheets when the shelf isn't empty (slows down every log).

## Data model

One migration (`0019_gear`), forward-only, nothing to backfill: all tables are new, no existing column changes.
Indexes: equipment by room and by rack, serves by target, containers by product and day.

```
equipment(id, location_id → location, rack_id? → rack, kind, name, power, watts?, hours_per_day?,
          in_use_since date, notes?, status: active|retired, retired_at?, created_at)
  kind: light | pump | air_pump | fan | heater | other
  power: fixed | none | metered     -- metered = stored only (M3 hook); default fixed
  checks: watts > 0, 0 < hours_per_day ≤ 24, rack's room = location_id (in the service)

equipment_serves(equipment_id → equipment, target_type: system|vessel|plant, target_id)   PK (all three)

product(id, name, product_role, unit, dose_per_l?, dose_by_stage jsonb {}, notes?, archived_at?, created_at)
  product_role: nutrient | supplement | ph_down | ph_up | sanitiser | pest | medium | other
  unit: ml | l | g | kg | pcs       -- the container's unit
  dose_per_l: in the small unit (ml/L for ml|l, g/L for g|kg, pcs/L for pcs)
  dose_by_stage: { vegetative: 2.0, flowering: 3.0 } in the same unit; keys from SPECIES_STAGES

product_container(id, product_id → product, size, opened_on date, created_at)
  size: in the product's unit (5 for "5 l"); size > 0. The open container = the latest opened_on.

product_use(id, product_id → product, container_id → product_container, amount, time,
            target_type: system|vessel|plant|batch, target_id,
            maintenance_id? → maintenance ON DELETE CASCADE,
            treatment_id?  → treatment ON DELETE CASCADE,
            context: care | treatment | setup | sowing | other, note?, created_at)
  amount: always in the small unit (ml, g, pcs), amount > 0
```

- **Column names.** `product_role`, not `role` (nodes already have roles). `power`, `watts` and `hours_per_day`
  match the spec sketch (04 §3, 07 §0).
- **Units.** Containers are sized in what the label says (1 l, 10 kg); amounts are always typed and stored in the
  small unit, so "40 ml" never becomes "0.04 l". Share of a container = amount ÷ (size × 1000 for l and kg).
- **% left** = 1 − (uses in the open container ÷ its size), shown rounded to 10 % ("about 60 % left"), and
  "about empty" at or below 0. Never below zero, never a warning. Pieces show as "about 12 left".
- **`container_id`** is the container open at the use's time (the latest `opened_on` ≤ the use's date), set by the
  server. It's what Costs needs to turn a use into money.
- **Equipment `in_use_since`** (defaults to today) and `retired_at` bound the days Costs will count energy for.
  Changing watts later changes them for the whole history; good enough for an estimate (Costs can revisit).
- **What it serves** can be any active system, vessel or plant **in the same room**. Empty is fine (a room fan).
- Undoing a care log or deleting a treatment takes its uses with it (cascade). Setup and sowing uses point at the
  system / batch and are deleted on their own.
- **Retire vs delete.** Equipment: "Stopped using it" retires it (kept, greyed, out of the room total); delete is
  for mistakes and asks first. Products: "Finished, none left" archives it; delete only works while nothing
  used it.
- A room with equipment (active or retired) can't be deleted, like one with systems. Deleting a rack keeps its
  equipment in the room and clears the rack.
- **Moving rooms.** Equipment moved to another room drops its rack (unless one there is given) and what it served
  outside the new room. A rack moved to another room takes its systems and its equipment along; serves that now
  cross rooms are dropped. A system or vessel moved to another room stops being served by equipment left in the
  old one. A plant moving between placements keeps its serves as they are: plants are normally served through
  their system, and a stale one stays until the grower takes it off (like a plant that died).
- Light groups and plug entities aren't in the migration; M3 adds nullable columns.

## Screens

Mockups (phone + PC, same pass) go with this doc. Plain labels throughout; Focus layout, sage greens.

### Places › Shelf
- Tabs under the Places header: **Rooms | Shelf**. On Shelf the header's add button says **Add product**.
- Products grouped by role, in the table's order; empty roles are hidden. A row: name, then
  "5 l · about 60 % left" with a thin bar (every product has a container size, so every row has one).
- At the bottom: **Finished (3)**, folded.
- Empty shelf: one line ("Bottles, bags and media you use. Add one to log what you use and get doses
  worked out.") and the add button.
- **Wide:** the role groups are panels in two columns.

### Product page (`/products/:id`)
- Name, role, "Opened 12 Nov · 5 l", **about 60 % left** with the bar.
- **Dose:** "4 ml per litre", and per stage when set ("Vegetative 3 ml/L · Flowering 4 ml/L").
- **Opened a new one**: a small sheet with the size (prefilled from the last container) and the date (today).
- **Recent uses**: date, where, amount, which log ("Reservoir change · Tote A · 40 ml"). Each line has a remove
  ×: it asks once, then deletes that use (one logged by mistake, or a setup or sowing use). There is no
  "log a use" here: uses come with the logs.
- **Bottles**: the containers, newest first, the open one marked (phone: folded under the % card).
- Menu: Edit, Finished (archive) / Back on the shelf (restore), Delete (only when unused).
- The add/edit form: name, role, container size + unit, dose per litre (optional), "Different dose per stage"
  (folded: a field per stage the grower adds), notes.

### Room page › Equipment
- An **Equipment** card after the racks and systems: "LED panel · Light · 45 W · 16 h/day", second line what
  it serves ("Tote A, Tote B") and the rack. A total line: "4 things · 165 W" (watts of active `fixed` ones).
- **Add equipment** opens the sheet: name, kind (chips), watts, hours per day (shown for `fixed`), rack
  (optional), serves (checkboxes of the room's systems, vessels and plants not in a system), in use since,
  notes. "How its power is counted" folded: Watts × hours (default) / Doesn't use power. Metered isn't offered
  until M3.
- The edit sheet also has **Room**: moving it clears the rack and drops what it served in the old room.
- Retired equipment: "Stopped using (2)", folded.

### System and Vessel pages › Equipment
- A small card listing what serves it, each line opening the edit sheet. "Add equipment" pre-ticks this one.
  Hidden on retired systems when empty.

### "What you used" (the usage sheet and section)
One component, two shapes:
- **A section inside sheets that exist** (reservoir change, top up, pH/EC adjust, health treatment, new system,
  sow batch): below the existing fields, titled **What you used**, folded to one line when there's nothing to
  prefill ("+ Add what you used").
- **A sheet of its own** for one-tap kinds, opened from the toast or the history entry.

Inside: rows of **product + amount stepper** (in the small unit), a remove × per row, and **+ Add product**, which
opens a picker with the roles for this log first and "Everything else" folded below. For typed-as-you-go roles
(pH, sanitiser, pest, medium) the last product and amount used on this scope come pre-picked, with a line saying
so ("Last time on this system: 20 ml"). The sheet of its own also has **Nothing this time**, which just closes it.

**Prefill (the dose calculator)**, only for nutrient kinds (reservoir change, top up, fertilize, change water):
1. The set = the nutrients and supplements on the last log of a nutrient kind on this scope (so a 2- or 3-part
   line just works, and Cal-Mag stays once it's been picked; *my call*: "only when picked" read as "only after
   the first time it's picked", so a supplement used every change isn't re-added by hand each time). No last log: nothing prefilled, nutrients first
   in the picker.
2. Each amount = the product's dose for the stage × litres. **Stage** = the stage most of the scope's living
   plants are in (ties: the later stage); no stage dose → `dose_per_l`; no dose → the amount used last time.
3. **Litres** = the log's litres (reservoir change, top up). Fertilize (on any scope, a soil pot too) and change
   water where there's no reservoir volume show a litres stepper: last time's litres on that scope, else 1 L,
   never the pot's size. The one-tap sheet saves those litres on the log, so next time starts from them. Litres
   changed after a row was edited rescale only the rows still at their prefilled amount.
4. A line under the rows says where the numbers came from: "4 ml/L × 10 L, flowering". Every amount stays
   editable; one tap on Save confirms.

pH adjust: the free-text product box becomes the picker (pH down / up first, the last one used preselected); the
amount is the ml stepper that's already there. With an empty shelf it stays a text box, as today. Old entries
keep their `data.product` text.

### History
Care entries and treatments show their uses on a second line ("Part A 40 ml · Part B 40 ml"). Tapping a care entry
offers **What you used** to add or change them.

## Server

- `server/src/gear/`: `equipment` and `products` services and routes (`/api/equipment`, `/api/products`,
  `/api/products/:id/containers`, `/api/uses`), Zod schemas in `packages/shared/src/gear.ts`.
- Care logs, treatments, system create and sow accept an optional `uses: [{ product_id, amount }]` and write them
  in the same transaction. That keeps them in the offline queue with the log (idempotency key covers both).
- `POST /api/uses` (with `maintenance_id` or `treatment_id`) and `PUT` for the toast / history sheet; it replaces
  that log's uses. For a log still in the offline queue the action waits until it has synced (builder: disable
  it with a short note, or queue it after).
- `GET /api/dose?scope_type&scope_id[&kind][&litres]`: the prefill above at the scope's own litres, so the app and
  MCP agree. `kind` (default reservoir change) resolves the scope like the log would: a fertilize or change water
  on a plant stays on the plant. The app rescales it to other litres itself (`doseAtLitres`), offline too.
- `PUT /api/uses` takes optional `litres`, saved on a care log's data (a treatment ignores it). A PUT that changes
  nothing records nothing; a new or changed line of a finished product is refused.
- Every write records activity (`equipment.*`, `product.*`, `use.*`); the activity coverage test grows with them.
- Backup + export: `equipment`, `equipment_serves`, `products`, `product_containers`, `product_uses` in
  `EXPORT_TABLES` and `backup/data.ts`, with a restore test.

## MCP (same milestone)

- Read: `list_equipment` (by room / system), `list_products` (incl. % left), `get_product` (containers, recent
  uses), `list_uses` (by target), `suggest_dose` (scope, optional kind and litres → amounts and how). `find` also
  finds products and equipment by name; finished products and retired equipment come with their status.
- Write: `add_equipment`, `update_equipment` (incl. serves and moving rooms), `restore_equipment`; `add_product`,
  `update_product`, `open_new_container`, `archive_product`, `restore_product`; `log_usage` (product, amount,
  target, optional log id); `set_log_uses` (replaces a log's uses, optional litres, like the app's PUT).
- `log_care`, `add_treatment`, `create_system` and `sow_batch` take `uses`.
- Asked through elicitation: `retire_equipment`, `delete_equipment`, `delete_product` (unused only), `delete_usage`.

## Spec updates

04 §3 data model (equipment kinds incl. `pump`, the new tables), 07 §0 (equipment kinds), 05 roadmap (a row for
this milestone before MF), the UI design (Places tabs, usage section), CHANGELOG "Coming next".

## Left to the builder

- The exact toast layout with two actions on a narrow phone.
- Which stage dose keys the form offers first (the stages of the species on this grower's systems is a fine
  start; any of `SPECIES_STAGES` allowed).
- How the picker sorts within a role (most used last 30 days, then name).
