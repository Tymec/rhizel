# Costs: what growing costs, and what it gives back

> **Status:** Built · 2026-11-26 · milestone MF (released in 0.3.0); migration `0020_costs` · Historical record: code and docs/spec are the source of truth.

Builds on Gear (`2026-11-26-gear-design.md`, migration `0019_gear`). As built, prices go through dedicated MCP
tools (`set_price` for packets, equipment and plants, `set_container_price`, `list_unopened`), and energy and market
prices have `list_energy_prices`, `list_market_prices`, `delete_energy_price` and `delete_market_price`.

## Why

The grower wants to see what growing actually costs and whether a plant earns some of it back. Two kinds of
money matter:

- **What you paid**: shop trips and orders. Pots, soil, seeds, bottles of nutrient, a lamp.
- **What runs by itself**: electricity for lights, pumps and fans, every day.

Questions the Costs screens answer: *How much did I spend this month (or last month, this year)? Where did it
go? What has this plant cost so far, and has it given anything back?*

**Goals:**
- A **purchase log** that matches real receipts: one purchase per shop trip or order, with lines, an optional
  receipt photo, and who each line was for.
- **Splits** of a line across several plants or places: even by default, or by percent, amount or ratio.
- **Prices flow into the things they bought**: a seed packet's price splits per seed → batch → plant; a shelf
  bottle's price is charged as it's used (amount used ÷ container size × price); equipment and bought plants
  carry their own price.
- **Energy by fixed estimate**: watts × hours per day × the price per kWh, split across what the equipment
  serves.
- **Money in**: harvest value from an average market price per kg (or per piece) on the species, overridable per
  harvest.
- A **Costs page**: this month's total by default, a range picker (this month, last month, 3 months, 12 months,
  this year, custom), where the money went, the electricity, and the purchases.
- **Money in / money out** on each plant, harvest and history entry; small money cards on system, vessel and
  room pages; a fun **"Paying rent?"** badge on plants.
- A **currency** setting (default from the locale, e.g. PLN for a Polish one) and the **price per kWh** in Settings.
- Assistants (MCP) can do all of it (following the server spec's MCP parity rule).

**Non-goals:**
- Metered smart-plug energy (needs real plugs, D8, and real nodes). `power = metered` stays a stored value; the
  energy code has one place where a metered reading would replace the estimate (the hook), nothing more.
- Stock or inventory: no "bottles on hand", no reorder reminders (Gear's anti-goal stands).
- Several currencies or exchange rates. Budgets and spending alerts. Tax, VAT, invoices.
- Depreciation of equipment onto plants (see "Equipment purchases" below).
- Importing receipts by OCR or from bank exports.

**Anti-goals:**
- **Rewriting the past.** Changing the kWh price or a species' market price must not change earlier months or
  earlier harvests (owner, 2026-11-26). Prices have a "from" date.
- **Logging that gets slower.** Every price field is optional. A plant without any price just shows nothing.
- **A finance app.** No ledgers, no accounts, no double entry. Plain labels, minimal screens.
- **Seriousness about the badge.** It's a joke, never a verdict, never a nag.

## Decided with the owner (2026-11-26, not reopened here)

- Track what was paid, not what's in stock. Seeds and cuttings are just purchases.
- Splits: even, percent, amount or ratio.
- **Untagged purchases stay general (option A)**: they count in spending, never spread onto plants.
- Shelf usage is charged by the amount logged; a product never logged stays general spending.
- Energy: watts × hours/day × kWh price, split across what it serves. kWh price keeps its history.
- Currency setting, default from the locale, changeable. Amounts stored exactly.
- Money in = harvest weight × average market price per kg (or count × per piece), overridable per harvest; the
  market price keeps its history like the kWh price.
- The Costs page with the range picker; money in/out on plants, harvests and history; the "Paying rent?" badge.
- Receipts optional, stored with the existing photo storage.

## Approaches considered

### Where prices live
- **(picked, owner) A. One purchase log; lines can link to things.** A purchase = date, shop (free text),
  optional receipt photo(s), note, one or more **lines**. A line = what (text), amount, and either a **link**
  (a seed packet, a shelf product, a piece of equipment, a bought plant) or **who it was for** (plants,
  systems, vessels, rooms, batches) with a split, or neither (general). The packet / product / equipment /
  plant forms get a **Price** field that reads and edits the line behind them (creating a one-line purchase if
  there isn't one), so a price can be entered where the grower already is.
- B. A price field on each thing plus a separate "other purchases" list. Less to build, but a receipt ends up
  in several places, the receipt photo has no home, and the Costs list has to stitch four kinds of rows together.
- C. Plain purchases with no links. Loses the price per seed and the cost per use, which the owner asked for.

## How the money is worked out

Two views of the same money. Both use the same rules; they only differ in *when* and *where* a cost lands.

1. **Spending** (Costs page total): money **out of the wallet** in the range. A purchase counts on its date, in
   full, whatever it's linked to. Electricity counts per day. This is the number on top of the Costs page.
2. **Cost of a thing** (plant, system, room, harvest): money **attributed** to it. A purchase only lands on a
   plant when it was for that plant, through a split, a seed, or a logged use.

So a 5 l bottle bought in November is 89 zł of November spending; its cost reaches plants only as the grower
logs uses of it, month by month. A bottle never logged stays 89 zł of spending and never appears on a plant.

### Purchases and splits
- A line **for** targets has a split: `even` (default), `percent`, `amount` or `ratio`. Stored as normalised
  shares per target plus the mode (so the form shows what the grower typed). Percent must total 100, amounts
  must total the line; the form says so.
- A share on a **plant** lands on that plant. A share on a **system or vessel** lands on that system/vessel, and
  through it on the plants placed there **on the purchase day** (even split; `placement` rows). With no plants
  there, it stays on the system/vessel. A share on a **room** stays on the room (option A spirit: rooms are
  overhead). A share on a **batch** lands on the batch (see seeds).

### Seeds
- A line linked to a **seed packet** is the packet's price. Price per seed = price ÷ the seeds the packet
  started with (exact: current count + seeds taken by batches; approximate: the count it was added with).
  Unknown count: no price per seed; the packet's price stays on the packet and is general for plants.
- A **batch** costs seeds sown × price per seed, plus shares and uses logged on the batch (medium at sowing).
- A batch's cost goes to the plants that came out of it (`plant.origin_batch_id`), split evenly between them.
  Plants that died as seedlings, composted or given-away seedlings are not plants, so the survivors carry the
  whole batch. Until a plant graduates, the cost sits on the batch. (It's derived, so the share per plant
  changes as more plants graduate; fine.) A tray's own dated costs (its heat mat, a share on it) passed to a
  batch reach only the seedlings still on the tray that day (plants that graduate after it); none left, they
  stay on the batch. The batch's money card shows what landed on it and what a vessel passed to it.
- Cuttings and divisions cost nothing unless a line says so.

### Shelf uses
- A line linked to a **product** with a quantity (default 1) buys that many containers. Each container opened
  in Gear ("opened a new one") takes its price from a line: the next unopened one, oldest first, preselected
  in the open sheet and changeable ("from Garden centre, 14 Nov · 1 of 2 left", or "no price").
  `product_container.purchase_line_id` holds the link. The price of a container already open (a product's
  first one, or one opened before its receipt was entered) is set or changed on the product page ("Its price
  · Change": a line with one still to open, a typed price, or no price); a new product can come with one.
  A typed price is a one-line purchase the app makes: typed again, that purchase takes the new amount (its day
  stays); replaced by another line or no price, it goes. A grower's own receipt line is never deleted: swapped
  out, it is unopened again.
  Editing only the date or the line text of such a purchase keeps it the app's; a shop, a note, a receipt or
  another line makes it the grower's.
  A line whose containers are open can't be removed, relinked or cut below them: the 409 says to change their
  price on the product page. Containers are called by role first (medium: bags; nutrients, pH, sanitiser,
  pest: bottles), else by unit (pieces: packs; g/kg: bags; ml/l: bottles).
- Cost of a use = amount ÷ (container size × 1000 for l/kg) × container price (Gear's formula). It lands on the
  use's target (system / vessel / plant / batch) on the use's day, and from a system/vessel on the plants placed
  there that day. Containers with no price give uses with no cost.

### Equipment
- **Electricity**: for each day the equipment is in use (from `in_use_since`, skipping days it was retired), `power = fixed` and
  watts and hours set: kWh = watts × hours ÷ 1000; cost = kWh × the kWh price **on that day**. Split evenly
  across `equipment_serves`; a system/vessel share goes on to the plants placed there that day. No serves:
  the room. `power = none`: nothing. `metered`: the hook (today: treated like `none`, with a note). Missing
  watts or hours: nothing, and the Costs page lists it as "not counted: watts missing".
- **Equipment purchases**: a line linked to equipment is that equipment's price. It counts in spending and
  on the room's money card, **not** on plants (no depreciation; see non-goals). The equipment sheet shows it.
- **Periods**: `equipment_period` keeps a copy of power, watts, hours, serves and retired/in use at every change,
  and each past day uses the period it fell in. Changing a light, moving what it serves, or retiring and
  restoring it never rewrites past days.
- Equipment that moved rooms: all its energy counts on its **current** room (moves are rare; the old room's
  history isn't recomputed). Builder may do better if it's cheap.

### Money in
- `market_price(species_id, from_on, per_kg?, per_piece?)` with history. A harvest's value = weight_g ÷ 1000 ×
  per_kg on the harvest day, else count × per_piece, else nothing. A **value override** on one harvest beats
  both. Value grown in a range = the harvests in it.
- The species page gets the price ("Average price: 24 zł/kg, from 1 Nov"), with "change from today" keeping
  the old one for older harvests.

### Energy price and currency
- `energy_price(from_on, per_kwh)`, history kept; Settings shows the current one and "change from" a date
  (default today). Before the first price: energy has kWh but no cost; the Costs page says "set a price per kWh".
- `currency` setting: an ISO 4217 code; default from the browser/server locale (PLN for pl), editable in
  Settings. Changing it relabels amounts, never converts them (one-currency app; the Settings text says so).
- Amounts are exact: purchase amounts in minor units (integers); unit prices (per kWh, per kg) as exact decimals
  with enough places (e.g. `numeric(12,4)`). Shown to 2 decimals, in the locale's format ("186,40 zł").

## Screens (mockups decide the look)

- **Costs page** (`/costs`):
  - Range picker on top (this month default; last month, 3 months, 12 months, this year, custom).
  - **Spent** total, split "bought" / "electricity", and **value grown** next to it.
  - **Where it went**: by room, and by kind (plants & seeds, shelf, equipment, other, electricity).
  - **Electricity**: each counted piece of equipment, kWh and money; the "not counted" line.
  - **Purchases**, newest first, with the add button; each opens the purchase sheet.
- **Where Costs lives (owner, 2026-11-26)**: a **"Spent this month" card on Today** opens the page on the phone
  (the bottom bar doesn't change); on PC, Costs is an item in the side nav.
- **Purchase sheet**: date, shop, receipt photo(s), lines (what, amount, link or "for" with split), note.
- **Plant page**: a money **card** (owner: a card, not a tab): out (seeds, shelf, electricity, bought for it), in (harvests), the net, and the
  badge. Lifetime by default.
- **Harvest entries**: their value; **history entries** with uses: their cost ("Reservoir change · 3,20 zł").
- **System / vessel / room pages**: a small money card (this month, lifetime); "See in Costs" opens the Costs
  page (this month; no filter to the place in this milestone). Their equipment rows say what each cost this
  month ("10,30 zł this month") and who it is shared with.
- **Packet, product (container open sheet), equipment, add plant (bought)**: a Price field.
- **Settings**: currency, price per kWh (with "from").
- **Species page**: average market price (with "from").

### The badge ("Paying rent?")
Lifetime money in ÷ money out on a plant, in joking tiers. **Owner picked style 2**: an icon plus a joking line.
The icon is a **little house** (not a face, so it never reads as plant health), drawn a bit differently per tier,
with a tier colour. Tiers: no costs yet → nothing; 0 % → "Freeloader"; 1–49 % → "Behind on rent"; 50–99 % →
"Almost paying rent"; 100–299 % → "Pays its rent"; ≥ 300 % → "Landlord". "Paid in good looks" is only for a plant
that can't be harvested and gave nothing back: a display plant, or a plant whose species has no fruiting stage and
no crop icon, no market price and no harvests. Any other plant that gave nothing back yet is a "Freeloader". The
percent never reads 0 % above Freeloader, and "×" figures are floored to one decimal. The line under the name comes from a few per tier ("Basil 2 owes
you 9,13 zł. It's working on it."), picked steadily per plant (not reshuffled on every render).

## Data (builder refines)

- `purchase(id, bought_on, shop?, note?, created_at)`; receipts = `photo` rows with owner type `purchase`.
- `purchase_line(id, purchase_id, what, amount_minor, quantity, link_type?: packet|product|equipment|plant,
  link_id?, split_mode?: even|percent|amount|ratio)`.
- `purchase_share(line_id, target_type: plant|system|vessel|room|batch, target_id, share, typed?)` (typed = what
  the grower entered, for the form).
- `product_container.purchase_line_id` (nullable), `harvest.value_minor` (nullable; the typed value that beats the market price).
- `energy_price(id, from_on unique, per_kwh)`, `market_price(id, species_id, from_on, per_kg?, per_piece?)`.
- Setting `currency`.
- All new tables in `EXPORT_TABLES` and the backup, with a restore test. Forward-only migration, safe on the
  populated prod DB: only new tables and nullable columns.
- Costs are **derived on read** (no stored totals), in one server module (`server/src/costs/`) shared by the
  page, the cards and the MCP tools.

## MCP tools (same branch)
`list_purchases`, `get_purchase`, `add_purchase`, `update_purchase`, `delete_purchase` (asks through
elicitation), `get_costs` (range + optional scope: plant/system/vessel/room/batch; spending and attributed),
`set_energy_price`, `set_market_price`, `set_harvest_value`. Prices on packets, products, equipment and plants
through their existing update tools where it fits.

## Calls settled after the builder check (designer's calls, owner to check)

1. **Vessels pass costs to their batches.** A cost on a vessel (share, use, energy) goes to the plants placed in
   it that day *and* the active batches in it that day (`seed_batch.vessel_id`, status active), evenly per plant
   or batch; batches pass it on to their plants as above. So a seed tray's heat mat reaches the seedlings.
2. **A line's amount is the line total.** With a quantity, each unit (container) costs amount ÷ quantity. A seed
   packet, a piece of equipment and a bought plant each have **at most one** linked line (unique on link type +
   id for those three); that's what the Price field edits. A spare part or a second order is its own line, for
   the room or general. Products can have many lines (one per order).
3. **"Where it went" is spending, not attribution**, so it always adds up to the Spent total.
   - *By kind*: packet or plant link → Plants & seeds; product → Shelf; equipment → Equipment; no link → Other;
     energy → Electricity.
   - *By room*: a line goes to the rooms of its targets on the purchase day (plants via their placement,
     systems/vessels/equipment via their room, batches via their vessel), in its split; links to equipment use
     the equipment's room; everything else (packets, products, general) → **No room**. Electricity by the
     equipment's room.
4. **Money cards show everything that passed through.** A system or vessel card shows all that landed on it,
   including what it passed on to its plants ("38 zł · 30 zł of it on its 4 plants"). A room card shows
   everything attributed inside it: room overhead, equipment purchases, and its systems', vessels' and plants'
   costs. Cards are views, never added together, so nothing double-counts. The engine keeps where each cost
   came from (one row per cost per final target, with its source).

## Left to the builder
Query shapes and caching for the derived costs; exact routes; how the purchase sheet's split editor is laid out
within the approved mockups; activity wording; the locale → currency mapping; rounding of shares (largest
remainder so shares add up to the line).

## Settled during the build

- **Where Costs lives:** the side-nav item sits after Propagate and before Settings (as the approved board shows),
  not at the end. In Settings, **Money** sits before Developer. The phone bottom bar is unchanged.
- **Currency** comes from the request's locale (the browser's language) until the grower sets one.
- **Deleting purchases:** a purchase takes its lines, shares and receipts with it. A container that pointed at one of
  its lines keeps its uses, now with no cost. Deleting a packet, equipment or a plant's price removes its linked
  line (and the purchase, if that left it empty). Changing the link or lowering the quantity of a product line whose
  containers already carry uses is refused with a 409; the grower clears the bottle price first.
- **Shares** keep the order of their targets by name; rounding is largest remainder, stable by target order.
- **Money cards:** the server sends `month_parts` so a place card shows this month's parts every month, and part
  details are structured (names, "its share of tote A", batch sown date, plants that made it) for the web to word.
- **Container words:** by role first (medium: bag; nutrient, supplement, pH, sanitiser, pest: bottle), else by the
  unit (pcs: pack, g and kg: bag, ml and l: bottle).
- **Seed batches** have `done_at` (when the grower marked the batch done): its seed cost stops being spread after that.
- **Harvest value** is one number everywhere: the typed value if there is one, else weight or count times the price
  of that day; the view also says where it came from.
- **Exports:** the new tables sit before products in the export order (restore needs the parents first), not at the
  end.
