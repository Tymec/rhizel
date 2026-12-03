# App v1 — UI design (look, feel, layout)

> **Status:** Built · rounds 1–7, 2026-11-21 → 2026-11-25 (released in 0.4.0) · Historical record: the live UI rules are [docs/spec/08-ui-style-guide.md](../spec/08-ui-style-guide.md); this doc isn't updated any more. Since 0.4.0 search lives in the desktop sidebar, not in a box on each wide page (§11.8).

Approved by the owner on 2026-11-21, after five rounds of clickable mockups. Round 6 (approved 2026-11-22) added §11: wide screens, depth, motion, and new Places, Propagate and Move designs. Round 7 (2026-11-25, released in 0.4.0) added §12: UI consistency ground truth, Dialog vs. Subpage policy, Settings & secondary screen standards, and desktop Plants/logging refinements. For the actionable, agent-ready component, spacing, alignment, and pre-review rules distilled from §11–§12 and subsequent reviews, see **[docs/spec/08-ui-style-guide.md](../spec/08-ui-style-guide.md)**. Where a later section or `08-ui-style-guide.md` disagrees with an earlier section, the newer rule wins.
**Extends:** [plant app v1 design](2026-11-20-plant-app-v1-design.md) §7 (screens). Where the two disagree on how something looks or behaves on screen, this document wins.

## 1. Intent

The app is used one-handed on a phone, standing next to the plants, often mid-task. The owner is a minimalist who gets overwhelmed when a screen throws too much at them. Things that put them off other apps:
- crowding (Bearable, recent VS Code);
- Planta's look, its notification spam and its AI features;
- only being able to archive things.

Things they liked:
- Hevy: logging a set in two taps;
- Sure: calm and neutral;
- Sync and Steam.

So the app must be:
- **calm:** few things per screen, details one tap away;
- **fast to log:** a value in two or three taps, an instant save, Undo;
- **plain-spoken:** no internal codes or jargon on screen.

**Goals**
- Logging stays faster than a paper notebook (design §2).
- The plants list stays calm at 100+ plants.
- Care status is visible at a glance without nagging.
- The design leaves room for sensor nodes and auto-dosing without a redesign.

**Non-goals (v1)**
- Custom themes beyond light and dark.
- Animations beyond those listed in §11.4.
- The 3D view, which is a separate plugin (M6, 05-roadmap).

**Anti-goals.** The work fails if it ships any of these, even when it technically works:
- a screen that needs scrolling to find its main action;
- a notification for every task;
- a label the owner has to guess at, such as `R1C1` or "Rotate";
- an action whose only undo is to hunt for it in the history.

## 2. Approaches considered

Three directions were built as clickable mockups (round 1):

| Direction | Model | Verdict |
|---|---|---|
| Calm | Sure: light, airy, plain rows with thin dividers | Liked the look, especially the sage greens |
| **Focus** | Hevy: dark, bold type, a card per group, big buttons and steppers | **Chosen**, with Calm's green palette instead of its blue |
| Library | Steam / Sync: photo shelves, monospace readouts | Rejected ("looks the worst") |

Later rounds tried several layouts for Today and Places:
- **Places:** the "By place" cards were chosen.
- **Today:** the owner couldn't pick between "Lists" and "By task", so both ship behind a **Group by** switch (§6.1).
- **Roomy** (big text, no cards) was rejected.

## 3. Visual system

### 3.1 Colour tokens

The app is dark first, with a full light mode. It follows the system setting, and Settings can override it with **System / Dark / Light**.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0f1210` | `#f3f5f1` | page |
| `--surface` | `#191d1a` | `#ffffff` | cards, sheet, tab bar |
| `--surface-2` | `#242925` | `#e9ece6` | inputs, stepper buttons, chips |
| `--line` | `#2c322d` | `#e0e4dd` | dividers inside cards |
| `--text` | `#eef1ed` | `#161a17` | |
| `--muted` | `#97a099` | `#626a64` | secondary text |
| `--accent` | `#7dbb98` | `#2f6b4f` | everything tappable, OK states |
| `--accent-text` | `#0f1a13` | `#ffffff` | text on accent |
| `--soft` | `#1f2c24` | `#e3eee7` | icon tiles, OK badges |
| `--warn` | `#e2a265` | `#a85a14` | overdue, out of range, issues |
| `--warn-bg` | `#3a2a1b` | `#f6e8da` | |
| `--danger` / `--danger-bg` | keep plan 1's values | | destructive buttons, errors |

There is one accent. Semantic colour (warn, danger) is never used for decoration.

### 3.2 Type

- **Font:** Manrope, self-hosted through `@fontsource-variable/manrope`, so there are no third-party requests and the installed PWA works offline. Fallback: `system-ui`.
- **Scale (px):**
  - page titles 30, weight 800;
  - sheet titles 19, weight 800;
  - section titles 17, weight 800;
  - body 15, weight 500/700;
  - secondary 13;
  - labels 12;
  - stepper values 40, weight 800.
- Numbers that line up use `tabular-nums`.

### 3.3 Shape and spacing

- Card radius 16, tile and button radius 14, chip radius 999.
- Page gutter 18, gap between sections 18, gap inside groups 8.
- Tap targets are at least 44 px. The main buttons are 56 px tall.
- Cards (`--surface` on `--bg`) group related rows; rows inside a card are separated by `--line`. Depth (edges, panels, shadows) follows §11.3.

### 3.4 Icons

- **UI icons:** one stroke set (24 px grid, 1.8 stroke, round caps), inline SVG in `web/src/components/icons.tsx`. No emoji in the UI.
- **Plant type icons:** pepper, tomato, strawberry/berry, herb, leafy, cactus/succulent, foliage, flower, seedling/other. Each species file names one (`icon:`). A plant shows **its latest photo** when it has one and its species' type icon otherwise, on a `--soft` rounded tile.

## 4. Words on screen

- Spots read **"Row 1 · spot 2"** on a grid, **"Slot 2"** on a tower, **"Jar 2"** in a jar group, and the vessel's name in propagation. The internal site key (`R1C2`) never appears on screen.
- Care actions use plain verbs: Top up, Nutrient change, Reading, Clean, Flush, Calibrate probes, Water, Feed, **Turn pot** (not "rotate"), Repot, Prune, Wipe leaves, Mist, Change water.
- Times are relative: "today", "yesterday", "3 d ago", then dates ("9 Nov"). Due states read "due today", "due in 2 d", "2 d late".
- Every string stays in `web/src/strings.ts`.

## 5. Interaction

- **Navigation (phone):** a bottom tab bar (Today · Plants · Places · Propagate · Settings). Detail pages slide in from the right (280 ms) and Back slides them out. Wide screens: §11.1.
- **Logging sheet:** logging opens a bottom sheet. It holds:
  - for numbers, **big +/− steppers** with quick-add chips (e.g. +10 +25 +50 +100 g), pre-filled with sensible values (the targets, the last value, the reservoir volume);
  - one primary button, "Save <thing>".

  The sheet never needs the keyboard except for notes.
- **One-tap actions:** actions without values (Water, Turn pot, Clean, Repot…) save on tap. No sheet opens.
- **Instant saves:** a save shows up immediately. The cache is updated optimistically and rolled back with an error message if the server refuses.
- **Undo:** after every save, a toast "<what> · <where>" with an **Undo** button shows for 6 s.
- **Later undo:** tapping any history entry opens a sheet with **Edit** and **Delete entry**. Deleting a care entry moves "last done" back to the previous entry. This only removes log entries. Plants are never deleted, only ended (design §5.3).
- **Failed saves:** when a save fails, the sheet stays open with everything entered (plan 1 rule) and shows the server's message.
- **Motion:** §11.4.
- **Haptics:** `navigator.vibrate(12)` on save, where the browser supports it.

## 6. Screens

### 6.1 Today (landing page)

- **Title:** "Today" with the date.
- **Group by switch** (By time / By task), remembered on the device:
  - **By time:** a "To do" card (overdue first, then due today) and a "Coming up" card (due in 1–2 days).
  - **By task:** one card per action kind (all top-ups, all nutrient changes…), each place a row.
- **Each task row:**
  - a round check button: one tap marks it done, the row slides out, and the toast offers Undo;
  - the task "Top up", with "DWC tote A · 2 d late · about 3.5 L" underneath (two lines on every screen, so a long system name is never cut off);
  - tapping the text opens the logging sheet to record values with it.
- **Empty state:** "All done for today".
- **Tab badge:** the Today tab shows how many tasks are overdue or due today.
- Today ships with plan 3 (care tasks). Until then the tab stays a placeholder.

### 6.2 Plants

- **Header:** title with "N growing", and a search box that matches name, species, cultivar and place.
- **Groups:** one card per system or vessel, headed by name, room and count.
- **Rows:**
  - the plant's type icon or photo, with an amber dot when care is overdue;
  - name;
  - "species · stage · day N";
  - on the right, the spot ("Row 1 · spot 2") and an issue badge when a health issue is open.
- **Ended plants** are behind "Show ended plants (N)" at the bottom.
- An "Add plant" button sits in the header, with "Bulk add" behind it.

### 6.3 Plant page

From top to bottom:
1. **Header:** a 72 px icon or photo, the name, latin name · cultivar, and one "stage · day N" chip and one for where it lives.
2. **Open health issue** (if any): an amber card with the issue, its treatments, and Add treatment / Resolved.
3. **Care actions** (2-column tiles). Each tile shows when the action was last done.
   - The tiles depend on where the plant lives:
     - **hydro:** its system's reservoir actions (Top up, Nutrient change, Reading), labelled "Reservoir care · shared by N plants";
     - **soil:** Water, Feed, Turn pot, labelled "Pot care";
     - **vessel:** the vessel's care, e.g. Mist.
   - Plus **Harvest** once the plant is past the seedling stage (germinating, rooting and seedling hide it), and **More…** (a lone last tile spans the row).
   - More opens a sheet with the rest of the care kinds (including the no-reminder ones), then the plant's own actions: Note, Photo, Health, Stage, Move, End.
4. **Where it sits:** the system's lid map with this plant's spot ringed (§6.5). Tapping another plant opens it.
5. **Readings** (hydro): pH, EC and water temperature against the stage targets, with an amber dot when out of range. The footer reads "Manual · measured 3 d ago" or, with a node, "Live · updated 2 min ago" plus a sparkline per metric (§7).
6. **Harvests** (the weekly bars and the numbers in one card):
   - total, plus per week and best week once harvests fall in 3 or more weeks (one harvest would read the same number three times);
   - **records:** biggest fruit, smallest, average of N;
   - a **New** badge on a record set today.
7. **History:** the last 5 entries plus "See all N".
   - Entries of the system the plant sits in (top-ups, changes…) are included, marked with the system's name.
   - The full history screen is grouped by month, with filter chips: All, Care, Harvests, Readings, Health, Notes, Photos.
   - A harvest entry opens the weight of each fruit, with the biggest highlighted.
   - Harvests that set a record carry a **Record** badge.
8. The care profile with **Edit overrides** (plan 2 Task 11) sits under the readings, collapsed by default.

### 6.4 Places

**Replaced by §11.5.** The card contents below still hold inside the new room panels.


- Grouped by room.
- Each system is a **uniform card**, the same height whatever the system:
  - a fixed 96 px square on the left holds a mini map scaled to fit (grid lid, tower slots, jar row, or plant icons for soil pots);
  - beside it, four lined-up lines: name, "type · volume", last pH/EC ("live" when a node feeds it), and a status in plain words, coloured by state ("Top up due today" amber, "All good" green, "+2 more").
- Racks and add/edit flows from plan 1 stay, restyled.

### 6.5 System page

From top to bottom:
1. **Header:** name, "type · volume · room".
2. **Lid map:** a grid of holes, 52 px each. A filled hole shows the plant's icon and opens the plant; an empty hole is a dashed circle. Below it: "N of M spots used".
3. **Care tiles** (as §6.3) with **More…**.
4. **Readings card** (as §6.3).
5. **Reminders list:** each kind with its interval or "no reminder", and an Edit button (the rule editor ships in plan 3).
6. **History:** last 5 entries plus See all.
7. **Overflow menu:** edit, layout, leak test, retire. These are the plan 1 functions, restyled.

### 6.6 Propagate

**The list page is replaced by §11.6.** The batch page below is unchanged.


- One card per vessel: its seed batches as rows ("7 of 12 sprouted · day 34", with a % badge) and its plants as rows.
- Under each card, the vessel's care tile (e.g. Mist).
- A "New seed batch" button.
- **Batch page:**
  - three number tiles: sown, sprouted %, left to graduate;
  - "Log sprout count", using a stepper;
  - "Graduate seedlings", which opens the plan 2 wizard;
  - a counts list and "first sprout after N days".

### 6.7 Settings

A list of rows:
- notifications;
- daily digest time;
- quiet hours;
- reminders;
- units;
- timezone;
- **appearance** (System / Dark / Light);
- species;
- export.

A line under the list says "Reminders show as dots in the app. The only push message is the daily digest."

### 6.8 Login, forms, add plant, bulk add

These use the same tokens and components: text fields on `--surface-2`, one primary button, errors in `--danger`. No new layout ideas.

## 7. Care status and reminders (UI side of design §5.7)

- Every care kind on a scope (system, plant, vessel) has an interval or **no reminder**.
  - Defaults come from the templates (04 §4a).
  - **Repot, prune, clean and wipe leaves default to no reminder.** This replaces "repot reminder yearly".
- **Status per kind:**
  - **overdue** (amber dot): due today or late;
  - **due soon** (amber ring): due in ≤ 2 d;
  - **OK** (no mark);
  - **no reminder:** shows only "8 mo ago · no reminder".
- An overdue kind puts an amber dot on the plant's icon in lists and an amber status on the Places card, and lists the task in Today.
- **Push** stays as design §6 says: the daily digest only. The dots never send anything.
- **With a sensor node** on the system:
  - the Reading tile reads "Live from sensor" and has no reminder;
  - the readings card shows live values with sparklines;
  - an **Auto-dosing** row appears ("Off · comes with the doser"). It's switched on per system once the doser exists (M8+), and doses toward the same targets within the user's caps.

  Nothing else changes, so the design needs no rework when nodes arrive.

## 8. Back-end additions this design needs

| Change | Where |
|---|---|
| Harvests store optional **per-fruit weights** (`fruits_g: number[]`, ≤ 500 entries; when given, `count` = its length and `weight_g` = its sum). Stats add `biggest_fruit_g`, `smallest_fruit_g` and `average_fruit_g` (from the per-fruit weights, else weight ÷ count). The harvest response says whether it **set a record** (`record: true` when its biggest fruit beats every earlier fruit of the plant). | UI foundation plan |
| **Delete a log entry:** `DELETE` for harvests, journal entries, health scores and treatments. Timeline events carry their entry id. Maintenance and readings get the same in plan 3. | UI foundation plan |
| Species get an optional **`icon`** (one of the plant type icons, default `seedling`). The built-in files set it. | UI foundation plan |
| Care kinds allow **no reminder**, and the defaults change as in §7. | plan 3 |

## 9. Build order

1. **UI foundation plan.** This builds the base everything else uses:
   - tokens, the font, the icon set, appearance in Settings;
   - the component kit: page slide, top bar, card and row, tile, bottom sheet, stepper, toast with Undo, segmented switch, badge, plant icon, lid map, empty state;
   - the first three back-end changes in §8;
   - plan 1's screens restyled: Login, Places as uniform cards, the System page with the lid map, Species with an icon picker, Settings, and the bottom nav with icons.
2. **Plan 2, tasks 10–13**, rewritten to build on that kit: Plants, the plant page, Propagate, Bulk add.
   - The plant page has no care tiles or readings card yet, because maintenance logs and manual readings come in plan 3.
   - Its tiles until then are Harvest, Note, Photo, Health, Stage, Move, with End under More.
3. **Plan 3** adds care tiles, readings, reminders, Today and the digest, all in this design.

## 10. Left to the builder

- Exact sparkline size and smoothing.
- The empty-state wording, as long as it's short and plain.
- Whether the history highlight uses a background flash or an outline.
- Component boundaries inside `web/src/components/`.

## 11. Round 6: wide screens, depth, motion (2026-11-22)

The owner's verdict on the app as built: on a PC it looks like a stretched phone, it feels "primitive", Places and Propagate run together, and the Where picker is hard to read with several towers in a room. Round 6 mockups (six artboards: PC plant page, PC Places, PC Move; phone Places, phone Move, phone Propagate) were approved without changes.

The app stays phone-first. Everything in §1–§10 still describes the phone. This section adds the wide layout and the look changes that apply to both.

### 11.1 Wide layout

- **Breakpoint:** a viewport at least **900 px** wide is "wide". Below it the phone layout applies unchanged.
- **Side nav** (wide only) replaces the bottom tab bar: 240 px, `--panel` background, a hairline edge on its right.
  - Top: the app mark (leaf icon on a `--soft` tile) and "Rhizel".
  - Then the five destinations as rows (icon + label, 44 px tall, radius 12); the active one has a `--soft` background and `--accent` text.
  - Reserved for plan 3: a **Quick log** primary button above the rows, and the Today count badge on the Today row.
- **Pages use the width:** content max 1180 px, padding 30 px top and 40 px sides. Forms, Settings and other single-column pages stay at 720 px, centred.
- **Detail pages** show a **breadcrumb** ("Plants › Habanero 1") in place of the back link, and the search box (§11.8) on the right of that line.
- **Dialogs:** every sheet opens as a **centred dialog**: 90 px from the top, radius 24 on all corners, 560 px wide (860 px for the Move picker), a header with the title, the sub line and a close (×) button, and the primary button at the bottom right at its natural width (the Move picker has a footer: Cancel, then the primary button). The phone keeps its bottom sheets.
- **Toast:** bottom centre, 24 px from the edge (there is no tab bar to clear).
- **Plant page (wide):**
  - Hero row: a 260 px photo/icon square with an "Add photo" button on it; beside it the name (36/800), latin · cultivar, chips (stage · day N, where it lives as a link, an open issue in amber), a row of stat tiles (harvested, per week, best week, biggest fruit; shown once there is a harvest, per week and best week only from 3 harvest weeks), and the actions as a button row: **Harvest** (primary) then Note, Photo, Health, Stage, Move, More (outlined).
  - Below: two columns. Left (3 fr): open issue, care (plan 3), where it sits, harvests (a bar chart of grams per week for the last 8 weeks, empty weeks included (on the phone too); the best week in `--accent`, others in a darker green), targets. Right (2 fr): History with its filter chips and the last 8 entries.
- **Plants (wide):** the group cards sit in a grid (`auto-fill, minmax(420px, 1fr)`).

### 11.2 Tokens added

| Token | Dark | Light | Use |
|---|---|---|---|
| `--panel` | `#151916` | `#f9faf7` | room/vessel panels, side nav (a step between `--bg` and `--surface`) |
| `--edge` | `#222823` | `#e3e7e0` | hairline border on cards, panels, tiles |
| `--lift` | `0 18px 40px -30px rgb(0 0 0 / 0.7)` | `0 14px 32px -24px rgb(0 0 0 / 0.18)` | soft shadow under panels and the hero |
| `--hover` | `#202521` | `#f0f3ee` | hover background for cards and rows |
| `--dialog-shadow` | `0 40px 90px -30px rgb(0 0 0 / 0.8)` | `0 30px 70px -30px rgb(0 0 0 / 0.3)` | centred dialogs |

### 11.3 Depth

- Cards, tiles and stat tiles get a 1 px `--edge` border. Rows inside a card keep their `--line` dividers.
- Group panels (rooms on Places, vessels on Propagate) are `--panel`, radius 22, `--edge` border and `--lift`; the cards inside them are `--surface`.
- The page stays `--bg`. One accent, as before.

### 11.4 Motion and feedback

All motion uses `cubic-bezier(.2, .8, .2, 1)`. With `prefers-reduced-motion`, all of it is off.

| What | How |
|---|---|
| Detail page (phone) | slides in from the right, 280 ms (as before) |
| Detail page (wide) | fades in and rises 8 px, 200 ms |
| Sheet (phone) | rises from the bottom, 300 ms (as before) |
| Dialog (wide) | fades in and scales from 0.97, 200 ms; the scrim fades |
| Lists and card grids | items fade in and rise 6 px, staggered 30 ms, the first 8 items only |
| Buttons, tiles, cards | press: scale 0.97 for 120 ms |
| A completed task, a new history entry | as §5 (slide out; short highlight) |
| Loading | **skeletons**: grey shapes in `--surface-2` with a slow shimmer, shaped like the page's content, instead of "Loading…" |

Feedback:
- **Hover** (only on devices that hover): cards and rows take `--hover`, outlined buttons brighten their border, links lighten.
- **Instant saves:** a save whose result is visible on screen appears before the server answers, and rolls back with the server's message if refused. This already holds for log entries; it extends to **Move** (the plant's place and the lid maps change at once) and **Add room**.
- **Keyboard (wide):** Ctrl+K (⌘K on a Mac) opens search (§11.8). Escape closes any dialog.

### 11.5 Places

- **Header:** "Places", a line "4 rooms · 4 systems · 2 vessels · 17 plants" (phone: "4 rooms · 17 plants"), and an **Add room** button on the right (phone: a 44 px `--soft` square with a +, labelled "Add room"). Add room opens a dialog/sheet with the name field. The old "Add room" disclosure at the bottom goes.
- **One panel per room** (§11.3):
  - Header: the room name (21/800, 18 on the phone) as a link with a chevron, then "2 systems · 1 vessel · 8 plants", and **Add system** as a text button: right of the header on wide, a full-width row at the bottom of the panel on the phone.
  - Body: the room's systems **and its active vessels** as the uniform cards of §6.4 (wide: a grid, `auto-fill, minmax(320px, 1fr)`, 104 px picture; phone: a list, 64 px picture). A vessel card carries a small "Vessel" tag next to its name.
  - **Empty room:** a dashed box with the places icon and "Nothing here yet. Add a system (tote, tower, pot) or a propagation vessel."
- **Mini maps** on the phone are dots: a filled `--accent`-dark dot per used spot, a dashed ring per free one.

### 11.6 Propagate

- **Header:** "Propagate", "2 vessels · 2 seed batches · 5 young plants", and an **Add vessel** button (phone: the + square).
- **One panel per vessel**, in room order:
  - Header (a link to the vessel): a 44 px `--soft` tile with the vessel kind's icon (tray, jar, glass, pot, other), the name (17/800), "Living room · Cube tray · Rockwool". Plan 3 adds the vessel's care pill ("Mist today" amber, "Mist in 3 d" green).
  - **Each active seed batch** as an inner `--surface` card: name ("Dragon fruit seeds" = species common name, plus cultivar) and "day 34" on the right; a progress bar of sprouted ÷ sown in `--accent` on `--surface-2`; under it "7 of 12 sprouted" and "5 left to graduate".
  - **Its plants** as a row of small icon tiles (34 px) with a line of text: "3 young plants", or for a single plant "Monstera cutting · day 15". Tapping a tile opens that plant.
  - **New seed batch** as a text button at the bottom of the panel (as Add system on Places).
  - An empty vessel shows "Nothing growing here yet" above that button.
- "Show archived vessels" stays at the bottom.

### 11.7 Move picker (Where)

Used everywhere a place is chosen: Move, Add plant, the empty-spot flow, and the Graduate wizard. It replaces the grouped dropdown.

1. **Room:** a row of chips (pills, 42 px): each room with its count of systems + vessels, then **Not placed**. The selected chip is filled `--accent`. Phone: the row scrolls sideways.
2. **System or vessel:** cards (wide: 3 per row; phone: a list): a mini dot map, the name, and "1 free spot" / "3 free spots" / "Full" (grid layouts) or "3 plants" (single layouts and vessels). The selected card has a 2 px `--accent` border on `--soft`.
3. **Spot** (grid layouts only; a tower is a one-column grid): the lid map, large (66 px holes on wide, 54 px on the phone), on `--panel` with an edge.
   - **Here now:** the plant's current spot, ringed in `--accent`, labelled "Here now".
   - **Taken:** the occupant's icon on `--surface-2`, its name under it, dimmed; can't be picked (one plant per grid spot, §5.3 of the v1 design).
   - **Free:** a dashed ring with the spot name under it ("Row 2 · spot 3").
   - **Picked:** filled `--accent` with a check, a soft halo.
   - A line under the map: "Taken spots show who's in them. Pick a free one."
   - Single layouts and vessels skip this step: the container itself is the place.
- **Footer (wide):** "To Spare room · DWC tote A · Row 2 · spot 3", then Cancel and **Move here**. **Phone:** one full-width button "Move to Row 2 · spot 3".
- **Opening state:** the plant's current room and system are selected; nothing is picked yet, so the button is disabled until a different place is chosen.
- **Graduate wizard:** a spot picked for an earlier seedling in the same wizard shows as taken by that seedling's name.

### 11.8 Search (wide)

- A search box on the top line of every wide page: "Search plants and places", with a "Ctrl K" hint.
- Focusing it (or Ctrl+K) opens a dialog: a text field and results grouped as **Plants** (name, species, cultivar; living plants first), **Places** (rooms, systems, vessels). Matching is case- and accent-insensitive on the data already loaded; up to 8 results per group.
- Arrow keys move, Enter opens, Escape closes. With no text it lists nothing but a hint.
- The phone keeps the search box on Plants; no Ctrl+K.

### 11.9 Gear: shelf, equipment and what you used

Details in the [gear design](2026-11-26-gear-design.md).

- **Spaces tabs:** **Rooms | Shelf**, as Propagate's tabs (`?tab=shelf`). On Shelf the header add button says **Add product**. Products are grouped by role in a single centred column (`max-width: 920 px`) on wide screens; each row shows the name and `"5 l · about 60% left"` on the left with a compact inline progress bar beside the chevron on the right. Finished ones fold under **Finished (N)**.
- **Equipment card:** on the room page alongside racks and systems, and a small one on system and vessel pages. A line is `"LED panel · Light · 45 W · 16 h/day"`, then what it serves and its rack; the room total (`"4 things · 165 W"`) sits right-aligned inside the `.section-h` header beside `+ Add equipment`. It opens the equipment sheet. Retired equipment folds inside a matching bordered disclosure card (`.gear-stopped`, `Stopped using (N)`) underneath.
- **What you used:** an optional section in the sheets that exist (reservoir change, top up, pH/EC adjust, treatment, new system, sow batch), folded to "+ Add what you used" when nothing is prefilled. One-tap kinds get it as a second action on the "Logged" toast and from the history entry, opening a sheet of its own. Rows are product + amount stepper in ml, g or pieces; on a nutrient change the amounts are prefilled from dose × litres, with a line saying where they came from, and stay editable.

### 11.10 Costs: page, purchase sheet, money cards, badge, Money settings

Details in the [costs design](2026-11-26-costs-design.md).

- **Costs page** (`/costs`): a range picker in `.page-head-actions` beside `+ Add purchase` on desktop (below the header on phone; this month by default; last month, 3 months, 12 months, this year, custom), then **Spent** with "bought" and "electricity" and **value grown** beside it, **Where it went** (by room and by kind), **Electricity** (each counted piece of equipment with its kWh and money, plus a "not counted" line, or "set a price per kWh") and **Purchases**, newest first, with the add button. Phone: opened from a **Spent this month** card on Today (the bottom bar does not change). Wide: an item in the side nav after Propagate, before Settings.
- **Purchase sheet:** date, shop, receipt photos, lines (what, amount, then a link to a packet, product, equipment or bought plant, or "for" plants, systems, vessels, rooms or batches with a split: even, percent, amount or ratio) and a note. A new purchase starts on one blank line. A split that does not add up says so and cannot be saved. On wide screens it is a dialog: the lines table, with the selected line's editor beside it.
- **Price fields:** packet, product (when opening a new bottle, "from Shop, 14 Nov · 1 of 2 left" or "no price"; the open bottle's price with "Change" on the product page, and on a new product), equipment and add plant (bought) have an optional Price. Harvest sheets show "Value … · Change"; the species page shows the average price with "change from today".
- **Money cards:** a card on the plant page (out, in and the net, lifetime) and a small one on system, vessel and room pages (this month and lifetime; See in Costs opens the Costs page). Equipment rows there say what each cost this month. Cards are views of what passed through, never added together. Harvest entries show their value; history entries with uses show their cost ("Reservoir change · 3,20 zł").
- **The badge (style 2):** a little **house icon** plus a joking line, in a tier colour, drawn a bit differently per tier. Never a face, so it never reads as plant health, and never a task, notification or digest line. A plant with no costs shows nothing.
- **Settings › Money:** currency (relabels, never converts) and the price per kWh with a "from" date; sits before Developer.

## 12. Round 7: UI consistency ground truth (2026-11-25)

Every screen — core or secondary — follows the same rules so newer screens and older setup flows feel built by one hand. Where §12 and an earlier section disagree, §12 wins.

### 12.1 Dialog vs. Subpage policy

| Pattern | When to use it | Screens |
|---|---|---|
| **Dialog** *(bottom sheet on phone, centred modal on wide)* | Focused creation, logging, editing, or state-change flows launched from a list or detail screen, where staying over the underlying view preserves context. | Quick log, Move, Harvest, Reading, Care log, Note, Health, Stage, Add room, Add vessel, Add/Edit seed packet, New seed batch, **Add plant**, **Graduate seedlings**, Edit species/vessel/batch/system, Add photo, What's new, Search |
| **Subpage** | Navigable entities with their own URLs and history, or multi-section / bulk setup flows that need full width and vertical space. | Today, Plants, Spaces, Propagate, Costs, Plant, System, Vessel, Batch, Packet, Room, Product, Species detail, History, Activity, Settings, **Bulk add** *(paste + preview table)*, **New system** *(container/layout geometry + live preview)* |

Direct URLs (`/plants/new`, `/batches/:id/graduate`) may remain as route fallbacks using the exact same form/wizard components, while in-app triggers open them as dialogs (`size="wide"`).

### 12.2 Dialogs & logging controls

- **Scroll & footer contract:** every sheet/dialog is a flex column with a **pinned header** (`.sheet-head`), a **scrollable body** (`.sheet-body`), and a **pinned full-bleed footer** (`.sheet-foot`, edge-to-edge `1 px --edge` top divider) via `Sheet`'s `footer` prop or `<SheetFooter>`. Instant-pick sheets with no footer buttons (e.g. `RangeSheet` presets) hide `.sheet-foot:empty` and `.dialog .sheet-foot:empty` so no stray bottom divider appears. Never mix inset dividers with full-bleed footers or omit the footer bar on action dialogs (`Move`, `What's new`, `Harvest`, `Reading`, `Add plant`, `Graduate`).
- **Concise action labels & text-only dialog footers:** when a dialog's title, page title, or active tab already names the object (`Harvest`, `Reading`, `Add plant`, `Move …`, `Note`, `Edit vessel`, `Plants`, `Propagate`, `Packet`, `Batch`, `Vessel`, `Species`, `Nodes`, `Wishlist`), primary and secondary action buttons use short verbs (`Save`, `Add`, `Move`, `Sow`, `Photo`, `Edit`, `Archive`, `Graduate`, `Delete`) rather than repeating the noun (`Save harvest`, `Move to Row 2 · spot 3`, `Add plant`). Dialog footer buttons are consistently text-only across every dialog (including Wish detail). On Move sheets on phones, the picked destination sits quietly above the short `Move` button. Keep explicit nouns on multi-entity screens (`Add room`, `Add system`, `Add rack`, `+ Unit node`, `+ Pot node`) and final destructive confirmations (`End plant`, `Delete for good`, `Yes, retire`, `Remove wish`).
- **Steppers:** each stepper sits inside a framed `--panel` card (`--edge` hairline). Its unit sits inline beside the centred numeral inside `.stepper-val-wrap` (`18.0 L`, with `aria-valuetext` on the `spinbutton`), never orphaned in the top-right corner. Optional target range hints sit quietly underneath. On wide screens, multi-metric logging (`Reading`, `Harvest`, `Sprout count`, `Graduate` step 3) packs into a 2-column grid, and clicking (or pressing Enter on) any stepper numeral switches it to a direct numeric input.
- **Scrim & focus:** frosted backdrop scrim (`backdrop-filter: blur(6px)`), body scroll lock, and keyboard Tab focus trapping while open.

### 12.3 Navigation & Settings

- **Wide sidebar:** brand mark + **Quick log** (`40 px`) + persistent **Search (`Ctrl K`)** trigger at top; the primary destinations (`Today`, `Plants`, `Spaces`, `Propagate`, `Costs`, `Settings`, `Activity`); a single compact footer row holding the version link/dot on the left and a quiet **Log out** button on the right.
- **Phone bottom bar:** solid `--surface` with a `1 px --edge` top hairline (no translucency that lets dark-mode text ghost behind icons). Five balanced slots: **Today · Plants · `+` · Spaces · Propagate**, where the central `+` is a protruding `54 px` `--accent` circle (`border: 4px solid var(--bg)`) that opens Quick log + quick-add shortcuts. **Settings** moves to a calm header icon button (`44 px`) on the top-level phone tabs (with the release update dot when a newer version is available), keeping the bottom bar uncrowded.
- **Developer feedback trigger:** desktop keeps the floating bottom-right feedback button in Developer mode; phone hides the floating button so it never covers content, triggering feedback via deliberate phone shake (`devicemotion`) with a **Send feedback** fallback in `Settings › Developer`.
- **Instant tab switching:** switching top-level tabs (and wide Settings tabs) renders immediately in a single frame without remounting `<main>` or cascading per-item opacity delays (`.stagger`), keeping navigation crisp and free of perceived lag.
- **Wide Settings layout:** now that Settings has 8 sections (`General · Notifications · Species · Assistants · Nodes · Data · Money · [Developer]`), wide screens graduate to a Linear-style Settings sidebar (replacing the main sidebar with a `← Back to app` link and the vertical Settings section list, avoiding two vertical sidebars side by side) with a centred `820 px` content pane (`30 px 40 px 48 px` padding). Phone keeps the grouped card list with Log out at the bottom, which scales to any number of sections.
- **Section rhythm:** avoid sandwiching small standalone buttons between full-width cards. Put creation actions (`+ New key`, `+ Add`) right-aligned in section headers, backup actions (`Back up now`, `Download a backup`) right-aligned in the top backup status row, file lists under their own section heading (`Saved backups`), and secondary jumps (`See what assistants did in Activity`) as quiet inline links rather than boxed cards. Section intros (`Species`, `Assistants`, `Nodes`, `Changelog`) use `.settings-intro` (`margin: 0`) so top spacing matches every tab.
- **Settings rows & dividers:** every adjacent `.kit-row` / `.notify-line` pair inside a `.kit-card` shares a uniform `--line` divider. Rows inside a list card share the same left text axis (e.g. `This device` uses a muted dot + right-aligned sage `Turn on` pill, aligned flush with registered devices below it). On `Notifications`, `Quiet hours` and `Late after` controls share the same width (`172 px`) so right-rail inputs align vertically. On narrow screens (`≤ 560 px`), toggle-with-value settings (`Daily digest`, `Quiet hours`, `Late after`) split into individual cards with **Label + Switch** on row 1 and a flat hairline-divided value row underneath (`Send at`, `Hours`, `After` left, control right) — avoiding nested borders and cramped single-line rows while keeping desktop single-line.
- **Activity details:** on wide screens, the right detail card sits under a matching `Details` `.step-h` heading aligned with the left `Today` card, uses `--surface`, and renders every section (`Who`, `Why`, `What`, `Done together`) with the same stacked uppercase-label + recessed-block structure.
- **Exports:** every download link uses consistent right-aligned format/download affordances (`JSON` pill for full export; balanced responsive tile grid with `CSV` + icon for spreadsheets, `minmax(215px, 1fr)`).
- **Changelog:** every release card keeps uniform `18 px 20 px` padding, calm `14.5 px / 1.55` line height, and `--accent` list markers.

### 12.4 Core & secondary page conventions

- **Plants, Propagate › Seeds & Spaces › Shelf (wide & phone):** single-column grouped list (`max-width: 960 px` on Plants, `1120 px` on Propagate, `920 px` on Shelf; compact one-line rows with inline metadata and right-aligned inline progress bars on Shelf) — avoids uneven multi-column masonry heights or grid voids across groups of different sizes and keeps `Used up` / `Finished` aligned with active groups. Status badges (`1 issue`, `Settling in`, `Sow soon`, `Old`) render in `.kit-row-badges`: on wide screens they sit calmly between the inline metadata and the flush-right spot/count column (never indenting title, subtitle, or right-side alignment); on phones they sit cleanly below the subtitle so plant/packet titles never truncate and right-side spot/count stays aligned.
- **Section headings outside cards & 2-column alignment:** on Plant, System, Vessel, Room, Product, Costs, Batch, and Packet detail pages, every section (`Spots`, `Care`, `Where it sits`, `Readings`, `Nodes`, `Money`, `Equipment`, `Harvests`, `Reminders`, `History`, `Photos`) uses a `.section-h` header **outside** its card (zero nested `<Panel>` + `<Card>` wrappers) so left and right columns start on the exact same vertical baseline (open health issue alerts on wide Plant detail span full width above `.plant-cols`). Never stretch variable-height list cards (`Recent uses`, `Equipment`, `Plants`) to match a taller neighbor.
- **System & Vessel (wide):** two-column `.system-cols` (`3fr / 2fr`) with header actions right-aligned in `.page-head-actions`. On `System`, `Spots ↔ Readings` and `Care ↔ Nodes` pair horizontally with `Reminders` left and `Money` + `Equipment` + `History` right; on `Vessel`, `Seed batches ↔ Money` pair as a stretched top row when both are present (falling back cleanly otherwise), followed by `Plants` + `Care` + `Reminders` left and `Equipment serving it` + `History` right.
- **Narrow inspection & setup pages:** `Batch`, `Packet`, `History`, `Species detail`, and `Bulk add` use `page-narrow` (`800 px`) so single-column lists and forms never stretch across `1180 px`.
- **Detail headers:** badges sit vertically centred beside the title (`align-items: center`), and edit/primary actions sit in `.page-head-actions` (never as a full-width card at the bottom of the page). On wide Plant detail, the photo stretches to align flush with the action buttons row. On phone Packet detail, the icon aligns to the top of the title with badges and age metadata cleanly underneath. On `Batch`, the cultivar (when present) leads as the `<h1>` with species + sown date underneath so long names stay readable on phones.
- **Forms & required markers:** wrap form groups in `--surface` cards (styled `<fieldset>` / `.form-surface`, never raw notched browser borders), pair short inputs into 2-column `.form-grid-2` rows on `≥ 640 px`, and give `New system` a 2-column wide layout with a sticky live spot-preview card on the right. Required fields display a theme-aware red `*` via CSS `.field-req::after { content: " *"; color: var(--required); }` (never a child `<span>*</span>` inside `<label>`, preserving `getByLabelText`) paired with `aria-required="true"` on the control, instead of suffixing optional fields with `(optional)`.
- **History:** timeline text clamps to 3 lines in the list; tapping any note opens the full untruncated text inside the entry sheet.
- **Unified controls:** every focusable element uses `--accent` `:focus-visible` rings; every input/select/date field uses `44 px` height, `12 px` radius, and `--focus-ring`; paired mobile `.header-actions` buttons use `minmax(0, 1.35fr) minmax(0, 1fr)` with centred text and horizontal padding.
- **Colour schemes (Settings › General):** per-device `rz-palette` (`data-palette` on `<html>`, omitted for `default`) offering six palettes with dark and light tokens: **Default** (charcoal + sage), **Terracotta** (warm charcoal + terracotta highlights), **Slate** (cool blue-slate + mint), **Moss** (deep forest green + luminous leaf), **Espresso** (warm dark soil + fresh sage), and **Heather** (muted violet).
