# Rhizel — UI Styling & Component Guide (Agent Reference)

> **Status:** Active ground truth for all web UI work (since `v0.4.0`).
> **Scope:** Every contributor or agent adding, modifying, or reviewing screens, cards, dialogs, forms, or styles in `web/` **must** follow this guide before opening a PR or requesting human review.
> **Relationship to other docs:** Extends and operationalises [App v1 — UI design](../design/2026-11-21-app-ui-design.md) (§11–§12). Where an older feature mockup or earlier section disagrees with a rule here, **this guide wins**.

---

## 1. Core Principles & Canonical Terminology

1. **Built by one hand:** New features must reuse existing layout shells, card primitives, header patterns, dialog contracts, and tokens. A new thing uses an existing part (§2.2). When none fits, change the part, or add one, for every place at once: never a one-off card, button or breakpoint.
2. **Calm, scannable, aligned:** Visual alignment is a functional requirement, not a late polish pass. Headers, card edges, row baselines, and form labels must line up cleanly across desktop (`1440×900`, `920×900`) and phone (`390×844`).
3. **One-handed phone, spacious desktop:** Phones prioritise `44 px` touch targets (text links, `.link-button` and section-heading actions grow to `44 px` under `pointer: coarse` without moving the layout), single-column clarity, and bottom sheets; desktop (`≥ 900 px`) uses wide two-column detail layouts, centred dialogs, and compact one-line rows without wasting space or squeezing forms.
4. **Zero regressions on edge states:** Every layout must look intentional when optional cards (e.g. `MoneyCard`, `EquipmentCard`, `Notes`) are absent, when a list is empty, when an entity is ended/archived (dimmed to `0.6` opacity via `Row dim` / `.vessel-archived`), while loading (pending views show height-matched `Skeleton` / `.skel` placeholders, never blank holes; refetches keep prior data dimmed via `placeholderData` / `.is-stale`), and across both dark and light modes in all 6 palettes. A view that fails to load shows `loadErrorText(error)`: in a `.form-error` (add `role="alert"` when nothing else announces it) for a section, list or sub-screen, and in `<p className="page muted">` when a whole detail page can't load (never a skeleton that stays, and never the save wording "Your changes are still here"); `errorText` is for failed saves.
5. **Canonical UI terminology (all user-facing copy lives in `web/src/strings/`):**
   - Use **`Spaces`** everywhere in UI labels, navigation, breadcrumbs, headings, and search — **never** `Places` (the URL route remains `/places`).
   - Use **`Owned`** for acquired Wishlist items (`Show owned`) — **never** `Got`.
   - Use **`Enabled` / `Disabled`** for switch and feature states — **never** `On` / `Off` (binary sensor chart axes keep `On`/`Off`).
   - Use plain-spoken everyday verbs (`Turn pot`, never `Rotate`; `Money so far`, never bare `So far`) and never leak internal keys or coordinates (`R1C2`, `change_water`, `maintenance_off`, a care kind such as `Custom`) onto screen. A list that can meet a key it has no words for falls back to plain words made from it, never to the key.
   - Use **`System`** for a tub, tray, bucket or jars with plants in water (never `Setup`), **`Owned since`** for when a plant came (never `Acquired`), **`Due`** for a job of today and **`Late`** for one from before (never `Overdue`).
   - A plant is **ended**, a system or vessel **retired**, a seed batch **closed**; each keeps its history. Anything that really goes is **removed** (never `Delete`).
   - Screens that aren't rebuilt yet may still say it the old way; use the right word when you change one.
   - Use **`Spots`** for the places in a system's lid (`Spot preview`, `These spots will be removed`) — **never** `Sites`.
   - Use **`Kind`** (never `Species`) for what a plant is, **`Variety`** (never `Cultivar`) on a plant, **`Split`** for a plant divided from another, **`How you got it`** for its origin, and **`Just for looks`** for a plant kept without care tracking. Settings sections are **`Look and time`**, **`Plant kinds`**, **`Backups`** and **`Password`**; **`Extras`** are the switchable features (`Costs`, `Supplies and wishlist`, `Sensor nodes`, `Assistants`); an extra's own settings page carries the same name as its switch.
   - Litres are written **`L`** everywhere (`5 L`, `about 0.5 L`), millilitres `ml`.
   - A care pill or status line names its task (`Mist in 3 d`, `Top up 1 d late`), never a bare `In 3 d`.
6. **A feature earns no space by existing:** it may show up only as a job that is due, a warning, a fact under `Details`, or an entry in a history. It never adds a menu item, or a card with nothing to say. Safety ([spec 06](06-water-safety.md)) is the exception: it never becomes less prominent.

---

## 2. Design Tokens, Themes & CSS Hygiene

The living version of §2.1 to §2.4 is in the app: Settings › Developer › **Style guide** shows every step, part, icon and word, drawn with the real tokens and parts.

### 2.1 The scale
Every size is a step of one scale, a custom property in `web/src/styles/base.css`. Nothing in between.

| What | Steps | Used for |
|---|---|---|
| Space | `--s2` `--s4` `--s8` `--s12` `--s16` `--s20` `--s24` `--s40` `--s48` `--s64` | 8 from a heading to its card and between buttons, 12 from a picture to its text, 16 inside a card and at a phone's page edge, 20 between cards, 24 around a dialog, 40 between columns, 48 at a PC's page edge |
| Text | `--t12` `--t14` `--t15` `--t16` `--t18` `--t20` `--t26` `--t34` | 34 page title (26 on a phone), 20 dialog title, 18 heading above a card, 16 name in a row, 15 text and buttons, 14 description, date and help, 12 under the phone's menu |
| Corners | `--r8` `--r12` `--r16` `--r20` `--r-round` | 8 inside a bar or picker, 12 buttons, fields, pictures and tiles, 16 cards, 20 dialogs, round for switches and meters |
| Heights | `--h` (44), `--row` (60) | buttons, fields and pictures; a row at least |

- **Colours** have the same names in every scheme: `--bg` page, `--surface` card, `--field` where you type, `--line` between rows and around cards, `--outline` around what you can tap, `--text`, `--muted`, `--accent` (the one main thing), `--accent-text`, `--accent-strong` (green text), `--soft` (picked, behind pictures), `--hover`, `--warn` and `--warn-bg`, `--danger` and `--danger-bg`, `--danger-solid` and `--danger-solid-text`, `--required`, `--focus-ring`.
- Older names (`--fs-*`, `--r-md`, `--radius`, `--radius-tile`, `--panel`, `--edge`, `--border`, `--surface-2`, `--tap`) point at these steps until every screen is rebuilt. Don't use them in new styles.

### 2.2 The parts
A screen is put together from these. It never draws its own control, and never restyles a part from outside.

| To show or ask | Part (`web/src/components/`) | Rules |
|---|---|---|
| A heading and its card | `parts/Section` with `CardFoot` | The heading stands above the card, a count or time beside it, one action at the end. The last line of a card is for the whole card (`Show older`). |
| Something that opens | `Row` in a `Card` (`kit`) | Picture, name, description, value, arrow, always in that order. The arrow always means "this opens". |
| A setting | `parts/SettingRow` | The control sits at the right end. On a phone anything wider than a switch goes under the name. |
| On or off | `Switch` | Works at once, without Save. |
| One of a few short words | `Segmented` (`kit`) | Two to four words. |
| One of some pictures | `parts/Tiles` | Radio buttons that look like tiles. |
| One of some longer answers | `parts/Options` | A list of radio buttons; each may have a line under it. A list that can grow, such as rooms, is a menu (`SelectField` in `fields`). |
| A count | `Stepper`, `MiniStepper` | Minus and plus (§7). |
| An amount, text, date, time | `fields`, `DateField`, `TimeField` | The name is above the field. An amount is typed, with its unit. |
| A long text | `parts/Writing` (`WritingBox`) | Its tools (heading, bold, list, photo) sit in one row on top. |
| A photo | `parts/Photo` (`PhotoTile`, `PhotoOpen`) | A small square in a grid, or a wide one on a page. A tap opens it large. |
| Something to do | `parts/Button` | `main` (green) is the one main thing here, `plain` (outlined) anything else, `danger` (red) ends or removes and only inside its question, `link` only for Undo, Back and Show all. |
| How things stand | `parts/State` | One strip for all states: `ok`, `todo`, `wait`, `warn`, `danger`. |
| Search in a list | `parts/Search` (`SearchField`) | On top of any list that can get long; filters while you type (§4.7). |
| A dialog | `Sheet`, `SheetFooter`, `SaveForm` | §6.2. |
| A question before ending or removing | `parts/Confirm` | The button names the action (`End plant`), never `OK`. |
| A menu of actions | `ActionMenu` | §4.5. |

- **What you can tap** is a button, a switch, or a row with an arrow in a card. Nothing else looks tappable, and nothing tappable looks like plain text. A `+` logs at once; tiles and bars choose one.
- **The classes behind the parts** (`.button-main`, `.button-soft`, `.actions`, `.kit-card`, `.kit-row`) stay for screens that aren't rebuilt yet. `.button-soft` and `.button-outline` look the same: they differ only in width.
- **A new part** goes in `components/parts/`, on the Style guide page and in this table, in the same change.

### 2.3 Icons
- One icon has one meaning everywhere, listed in `web/src/strings/iconMeanings.ts`; the types make a new icon without a meaning fail. Icons come from `components/icons.tsx`.
- Sizes: 16 in a line of text, 18 in a button, 20 in the menu, 24 in a picture.
- A plant without a photo gets the drawing closest to its kind.

### 2.4 Words
- **Sentences** are short and about the plant, not the app: say what to do (`Test the sensor`), then what happens next. Contractions are fine.
- **Full stops:** one sentence has none, two or more all have one. The grower's own notes are left as typed.
- **Several facts in one line** have a `·` between them, and a comma inside one.
- **Dates:** `Today`, `Yesterday`, then `21 Nov`; what is coming has its weekday (`Thu 31 Dec`). The year only where it matters, in Details.
- **Amounts** have a space before the unit: `400 ml`, `2.5 L`, `21 °C`.
- A button is named after what it does (`End plant`), never `Confirm` or `OK`.

### 2.5 The check
`web/test/one-look.test.ts` reads the sources and counts, per file, controls drawn outside the parts, sizes off the scale and texts with a wrong full stop. `web/test/one-look.counts.json` holds what is left from before. A new file starts at 0 and a count can only go down:
- **Over its count:** use the part or the step the message names. Raising a number needs a reason in the pull request.
- **Under its count:** the message says which number to write, or which line to remove.
- **Page titles:** it also fails when a page title gets a size of its own. `base.css` has the only one: 26 on a phone, 34 on a PC.
- **What it can't see:** inline styles, the `font:` shorthand, sizes in `rem` or `em` or behind a custom property, and one count traded for another in the same file. Look for those in review.

### 2.6 Themes and CSS hygiene

- **No hardcoded colors** in page or component stylesheets (only semantic tier tokens in dedicated palette blocks that define both dark and light modes).
- **Six built-in palettes (`data-palette` on `<html>`, omitted for `default`), dark & light:** `default`, `terracotta`, `slate`, `moss`, `espresso`, `heather`. Never write `[data-palette="default"]` selectors (the attribute is deleted for `default`). Every new control, badge, divider, and focus state must preserve readable contrast across all 12 combinations.
- **No cascading fade-in delays on navigation:** Tab switches and route transitions render in a single frame (keep primary tabs and wide Settings on a stable `<main key="tab">`). Never reintroduce per-item `opacity: 0` stagger delays on primary views. **Allowed transitions** (both skipped under `prefers-reduced-motion`): swapping between the main sidebar and Settings sidebar slides in (`200 ms`, `side-in` in `motion.css`), and switching appearance or palette cross-fades (`300 ms` via `html.theme-fade`).
- **Photo fit setting (`data-photo-fit` on `<html>`):** Per-device preference in Settings › Look and time (`fill` default with attribute omitted, `fit` letterboxed, `stretch` `object-fit: fill`). New hero/plant photo frames must honour `[data-photo-fit="fit"]` and `[data-photo-fit="stretch"]`.
- **Tabular numerals:** Add `.tabular` (`font-variant-numeric: tabular-nums`) to every currency amount, count, percentage, date column, wattage, and sensor value so columns align vertically.
- **CSS class isolation (strict):** Before modifying or restyling an existing shared class (for example `.gear-fold`, `.kit-card-pad`, `.dialog .sheet-foot`), grep all callers across `web/src/`. If a new visual treatment applies to only one context (e.g. a card-framed disclosure row vs. a plain form `<details>`), create a dedicated class (e.g. `.gear-stopped`) instead of mutating the shared class.

---

## 3. Page Shell, Navigation & Headers

### 3.1 Navigation chrome
- **Desktop (`≥ 900 px`):** Persistent left sidebar (`240 px`, collapsible to a `64 px` icon-only rail via `.side-nav-toggle`; defaults to collapsed at `≤ 1100 px` narrow desktop unless toggled, shared across `SideNav` and `SettingsSideNav`) with brand mark, `+ Quick log` (`40 px`, only once a room exists), `Search` (`Ctrl K`, once a room or plant exists), then three groups from `navModel()` (`components/navItems.ts`): the four places (`Today`, `Plants`, `Spaces`, `Propagate`); **risen** rows (`Alerts` with an unseen-count badge while some are unseen, `Safety` with a status dot while a node moves water, an emergency is on, or Safety is in use and not all good); and **More** (`Activity`, `Gallery`, `Costs` while that extra is on, plus `Alerts` and `Safety` once a node or water system exists and they have not risen). The footer holds `Settings` (with a version dot when a newer release exists), the version and `Log out`.
- **Wide Settings (`≥ 900 px`):** entering `/settings/*` replaces the main sidebar with `SettingsSideNav` (`← Back to app`, `SETTINGS` label, vertical icon-labelled sections, version + `Log out` footer; shares the `240 px ↔ 64 px` rail toggle) beside a centred `820 px` content pane. The sections are `Look and time`, `Notifications`, `Plant kinds`, `Backups`, `Password` and the rest of General and Data, then `Extras` with its pages (`Costs` money, `Sensor nodes`, `Assistants`) as indented full-size rows with their icons, on a thin guide line from Extras' icon, and `About` (version, what's new). Never place two vertical sidebars side by side or cram 8+ sections into a horizontal tab bar.
- **Phone (`< 900 px`):** Solid `--surface` bottom bar (`1 px --edge` top border, never translucent; the active tab is `--accent` and bold, with no glow) with 5 balanced slots: **Today · Plants · `+` · Spaces · Propagate**, where `+` is a protruding `54 px` `--accent` circle opening Quick log + quick-add shortcuts. Never add a 6th slot. Every primary tab header ends in one `44 px` **More** button (`MoreButton`) that opens the `/more` page: a list card of `Alerts`, `Safety`, `Activity`, `Gallery`, `Costs` (as `navModel().more`, so a hidden extra is absent), then `I'm away` (a button that opens its sheet; the sidebar has it at the end of **More**), `Settings` and a `What's new` / version line. The More button carries at most one mark, by priority: the unseen-alert count, a safety dot, then a version dot. While Safety is pinned (the rule above) a `shield` icon button (`PhoneSafetyLink`) sits beside More in each tab header; it is never hidden then, and the emergency banner is unchanged. When Safety can't be read at all (a failed load with nothing cached) it is pinned too: not knowing is not "no water to guard". Back arrows on Alerts, Activity, Costs, Safety, Gallery and Settings return to More. A wide `/more` redirects to `/`.
- **Phone tab headers (`.tab-head` on `Today`, `Plants`, `Spaces`, `Propagate`, `Safety`, `More`):** the title shares one row with the header buttons and the subtitle takes the full width under them, so the date or the counts never wrap around the buttons. A new tab header button goes in the same cluster; check all five headers at `390 px` after adding one. The More button hands the tab's path to the page, whose back link names that tab (`‹ Plants`); opened any other way it says `‹ Today`.
- **Developer feedback trigger:** Floating bottom-right button on desktop only; hidden on phone (`@media (max-width: 899px)`), where feedback is triggered by deliberate phone shake (`useFeedbackTriggers` in `web/src/feedback/useShake.ts`) or `Settings › Developer › Send feedback`.
- **Costs for one place:** `See in Costs` on a room or system card opens Costs for it (a vessel's opens its room and says which). A `.chip-button` under the title names the place and clears it, keeping the range; a place with nothing in the range is one card with the ways out (`.button-outline`). A way out that removes its own button (the chip, `All time`, `Show all rooms`) moves the keyboard's focus to the range. A section with nothing to list is left out, and a range that starts before this month says that rooms count as they are today.

### 3.2 Page headers (`.page-head`)
- **Structure:** Left side holds `.page-head-main` (`<h1>` + optional single-line muted subtitle); right side holds `.page-head-actions` (`display: flex; align-items: center; gap: 8px;`).
- **Control alignment rule:** Place **all** page-level header actions and scope pickers (e.g. range selector pill, `Edit`, `Archive`, `+ Add purchase`, `+ New batch`) inside `.page-head-actions` on desktop at the one button size (§2.2).
  - **Do not** float a range pill or filter button unaligned in the middle of the header next to `<h1>`.
  - On phone, if a secondary scope pill (like `This month · November`) does not fit beside the title + square `+` button, place it cleanly as a full-width or left-aligned row directly beneath `.page-head`. The System page's `Maintenance` button does this, so a long system name never wraps around it.
- **Button hierarchy in headers:**
  - At most **one** filled `.button-primary` per header for the primary creation CTA (`+ New batch`, `+ Add purchase`).
  - Secondary or single non-dominant actions (`Edit`, `Photo`, `Archive`, `+ Add rack`, `+ Add product`) use `.button-outline`.
  - On phone top-level tabs, the primary add button is the `44 px` `.square-button` with `<Icon name="plus" />`.
- **Create menus:** a header that can create more than one kind of thing has one `+ Add` that opens an action menu (§4.5), not a button per kind. `Room`: `⋯` on every room (`Move things to an area`, only on a room with areas; `Edit room`) beside one filled `+ Add` (`.button-primary`: Area, System, Vessel, Rack, Equipment). `Propagate › Vessels`: the tab header's `+ Add` (outline on desktop and the square `+` on phone, the same button its other tabs use) opens Vessel, Seed batch. Rack, area and `Free-standing` headings don't carry `+ Add system`; a section's own add link (`+ Add equipment`, `Add reminder`) stays in its `.section-h` (§3.3).

### 3.3 Section headings (`.section-h`) — ALWAYS outside cards
- **No nested cards on detail & grouped-list pages (strict):** Never wrap a `.kit-card` inside a `<Panel>` or another bordered container on detail pages (`Room`, `System`, `Vessel`, `Plant`, `Product`, `Costs`) or grouped lists (`Shelf`, `Plants`, `Seeds`). `<Panel>` is reserved exclusively for top-level overview grids (`Spaces › Rooms`, `Propagate › Vessels`), where items sit as flat rows directly on the panel surface (no inner nested card borders, seed batches included). Names on these panels wrap instead of truncating; a badge or care pill follows the name or sits under the subtitle, never beside the title taking its width. Every detail or list section sits directly on `--bg` under an external `.section-h` header:
  ```tsx
  <section className="stack-tight" aria-label={title}>
    <div className="section-h">
      <h2>{title}</h2>
      {/* optional right-aligned count, muted meta, or compact link-button */}
    </div>
    <Card>…</Card>
  </section>
  ```
- **Two heading tiers, nothing else:** page sections use `parts/Section`, or `.section-h h2` on screens not rebuilt yet (18 px, 800, `--text`). Group labels inside a page (Settings groups, Activity days, timeline months, form-card titles, fieldset legends, the Settings sidebar groups, table headers, step counters) use one label style: 14 px, 600, `--muted`. Both are in sentence case, never uppercase. Never invent a third size, weight or spacing for these.
- **Uniform height (`--h`, 44 px):** every section heading is as high as the action it may hold, so left and right columns on two-column pages start on the same line. Never mix `<GroupHeader>`, `<Panel>`, and `.section-h` on the same page.
- **Consistent titles across PC and Phone:** Never shorten a section heading on phone if doing so makes it ambiguous out of context (use `Money so far` on both desktop and phone, never bare `So far`).
- **Header-aligned secondary actions:** Put section-level creation/navigation actions (`+ Add equipment`, `Add reminder`, `Log reading`, `See in Costs`, `+ New price from…`) right-aligned inside `.section-h`, never sandwiched as standalone buttons between cards.

### 3.4 Extras and the Welcome guide
- **Extras** (`Costs`, `Supplies and wishlist`, `Sensor nodes`, `Assistants`) are switches in Settings › Extras (`useExtras()` in `web/src/extras.ts`). An off extra hides its navigation rows, tabs, cards and prices and leaves its data alone; a page reached by link while off shows a calm `.extra-off` card with `Enable`. A switch is dimmed and locked on while data needs it (nodes exist, an assistant key works).
- **`shown()` rule:** navigation rows, tabs and the Extras switches use `shown(extras, key)`, which stays hidden until settings have answered, so nothing flashes on a new install. Page content uses `extras[key]`, which counts as on while loading, so a populated install never flashes away. A failed load or an older server means on.
- **Welcome guide** (`WelcomeCard`, top of Today while `GET /api/welcome` says show): one card with three steps (`Add a plant`, `Log care once`, `Turn on reminders`; done steps are ticked) and side doors (add many plants, grow in water, and bring back a backup until the first plant exists: a backup only comes back to an empty install) as a list card, with `Hide this guide` at the end. A ticked step says what happened (`Logged. It's one tap every time.`), not what to tap; step 1's line is the plant and where it is, without the name of a pot that is only called after the plant (`Basil · Kitchen`). The empty install's `Restoring from a backup?` line is left out while the guide shows. On PC it is an `800 px` column; on a phone each step's button sits full width under its words. Under the guide the empty `All done` card is not shown. It closes by itself when all three steps are done. A hidden, unfinished guide has a quiet `Show the welcome guide again` row in Settings › About.
- **Today's grouping** is one quiet `.today-group-link` (`Group by task` / `Group by time`) shown only with six or more tasks, not a switch.

---

## 4. Cards, Padding & Row Anatomy

### 4.1 List cards vs. Content cards (padding contract)
There are **three distinct card modes** — never conflate their padding:

| Card mode | Markup / Class | Padding | When to use |
|---|---|---|---|
| **List card** | `<Card>` (unpadded container) | `0` on container; rows carry `padding: var(--s8) var(--s16)` with a `1 px --line` divider between them that starts where the text starts. First row has **no** top border. | Interactive row lists (`Plants`, `Shelf`, `Room` systems/vessels, `Equipment`, `Recent uses`, `Purchases`, `Electricity` items). |
| **Content card** | `<Card className="…">` with explicit **`padding: 16px`** (e.g. `.money-card`, `.costs-card`, `.prod-card`). Prefer omitting `pad` when the custom class owns `padding: 16px` (or ensure the stylesheet loads after `kit.css`). | **`16px` symmetric** on all 4 sides (`display: grid` or `flex` with `gap: 8–12px`; reset direct `<p> { margin: 0; }`). | Totals, `MoneyCard`, `Where it went`, `Shelf` status (`About 64% left`), `Dose`, `Notes`, `Bottles`, `Settings` form cards. |
| **Timeline list card** | `<Card pad>` (`.kit-card-pad`, `4px 16px`) | `4px 16px` **only** because `.timeline-item` children already supply `11px` vertical padding. | `TimelineList` (`History`, `ScopeHistory`, `Harvests`, `Today` empty card). **Never** use bare `<Card pad>` for prose, stat blocks, segmented controls, or `<p>` text without an explicit `16px` padding rule. |

- **Matching horizontal text axis within a column:** Stacked list cards and content cards in the same column (for example `Where it went` and `Electricity` on `Costs`) must share the same horizontal padding (`16px`) so headings, row labels, and nested callout banners align cleanly on one vertical edge.
- **Padded footers / callouts inside list cards:** When a list card ends with a warning banner (e.g. `Not counted: …` in `Electricity`), place it inside a dedicated footer wrapper (`padding: 4px 16px 14px`) rather than letting it collide with the card edge or first-row border.

### 4.2 Standard list rows (`.kit-row` & peers)
- **Geometry:** `min-height: var(--row)` (60 px), `padding: var(--s8) var(--s16)`, a flex row with `align-items: center; gap: var(--s12)`. The same on a phone and a PC.
- **Left axis:** Optional icon/thumbnail → `.kit-row-main` (`title` 16 px bold + `sub` 14 px muted, both `.ellipsis` with `min-width: 0`).
- **Phone rows wrap, wide rows stay on one line:** below `1100 px` (phones and narrow desktops) a row's title and the line under it wrap instead of ending in `…` (`.kit-row-title.ellipsis`, `.kit-row-sub.ellipsis` and Shelf rows; one rule in `kit.css`). An error or a name is never cut off on a phone. Wide screens keep compact one-line rows. An Activity line is a sentence, not a name: it wraps at every width. An assistant's reason is one muted line under it (`.activity-row-why`, at most two lines; all of it under `Why` in the details), and History shows it the same way under `via …`.
- **Today task rows (`.task-row`) are two lines below `1280 px`:** the task on the first (`Top up`), then where and when on the second (`Herb jar on the windowsill · 1 d late · about 0.5 L`), so two rows for two systems never read the same. A pot or jar with one living plant reads plant-first: the plant on the first line (`Water · Aloe vera`), the pot on the second, left out when it only repeats the plant's name. The second line is `.task-sub`: its pieces wrap whole and a line never starts with a dot. From `1280 px` the row is one line: the task, then where and when right-aligned (`.task-where` truncates with an ellipsis, the task name keeps its width). The name of the pot, tray, plant or equipment a task is about is a plain link to its page (a plant-first row links both the plant and the pot; a plant named like its pot is one link, to the plant); the rest of the cell is one invisible `.task-tap` button, so the link is never inside a button, taps on words fall through to it, and under `pointer: coarse` the link's target grows away from the row's other line, not to a full `44 px`: a tap on that line must log the task, not open a page.
- **Empty lists:** an empty list's dashed box (`EmptyBox`) names the first step and offers it right there (`Add plant`, `Add room`): a link when it leads to a page, a button when it opens a sheet on the same page. The header's `+` is not the only way in.
- **Empty tab headers:** a header count line (`Wishlist`, `Propagate`, `Plants`, `Spaces`, `Shelf`) is `.zero-line` (`visibility: hidden`) while every count is zero, so it keeps its height and nothing jumps when the first item arrives.
- **Lines of dot-separated pieces** that can wrap on a phone (`.task-sub`, the node page's `.node-sub`) wrap between pieces, never inside a name and never with a dot at the start of a line. Short phrases that belong together (`2 d late`, `27 g`, `since 20:07`) use no-break spaces in their string.
- **Non-indenting badges (`.kit-row-badges`):**
  - Desktop: sit inline between metadata and the flush-right side column (never pushing titles or right-aligned counts out of column).
  - Phone: wrap cleanly directly under the subtitle so titles never truncate and the right rail stays flush.
- **Gear icons (`GearRow`):** small muted icons (15 px, no pill, no status colour) for the equipment reaching a thing: light (sun), heater (flame), air pump (wind), pump (drop), fan, in that order, one per kind; tools and `other` show none. A page shows every kind; cards and rows three at most, then `+2`. A heater keeps its set point beside the flame (`22 °C`); with several, the nearest one's counts (plant, then pot or system, then area, then the whole room), so a tray's own mat wins over the room heater. A kind whose plugs all say off has its icon at 40 % strength (the set point stays readable) and named `off`. The row's accessible name lists the kinds (`Light, heater 27 °C`) and each icon's tooltip names its devices (and a heater's probe reading). **A thing's own page** (system, vessel, seed batch, plant, under its place line) shows everything reaching it, whole-room equipment included; where the page has `What affects it` the row is a button that goes there (44 px on a phone). **Cards and rows** (room page, Spaces, Propagate, Plants) show only equipment picked for the thing or its area, never whole-room equipment, and are not separately tappable. The Plants list shows them only on a plant alone in its pot or system; plants that share one leave it to the system's card. On a list row the icons go through `Row`'s `badges` slot, so they wrap under the sub-line on a phone (above); in the Propagate panel they sit in the vessel's head. Nothing is drawn without gear.
- **Equipment rows lead with a picture:** an equipment row always has a 46 px lead in the plant's icon slot (`EquipmentLead`): its newest photo, else its kind's icon on the soft tile, so every title on a list starts on one axis whether or not it has a photo.
- **Progress bars inside rows:** Place progress indicators compactly **inline on the right** beside the chevron (`68px` phone / `108px` desktop, `5px` tall, `border-radius: var(--r-pill)`) rather than stacking a full-width bar underneath text that breaks standard row padding.
- **Trailing affordance:** Every navigable or sheet-opening row uses `<Row chevron>` (which renders `<Icon name="forward" size={16} className="kit-row-chevron" />` in `--muted`) and applies `@media (hover: hover)` `--hover` background feedback. Destructive action rows in action lists (such as `End plant` inside Plant `More…`) pass `danger` (`kit-row-danger`, plain `--danger` title text). Never use raw `›` or `×` characters.
- **Row + inline action** (`AlertRow`): a `60 px` navigable row whose one quick action (`Got it`, a compact `38 px` `.button-soft`) sits at the trailing end instead of the forward icon. The action is a real `<button>` outside the row's link; once done it becomes a muted `Seen`.

- **Light line:** inside `What affects it`, a last row `Light` (chevron) shows how the light reaching a plant sits against its kind's range, by Settings › Light: `23k lx · in range`, `≈ 26 mol/day · in range`, or both joined with a dot (DLI falls back to lux when no lamp lets it be worked out). The sub-line is green when in range, amber when low or high, muted with no verdict when the stage has no range, and muted with its date (`23k lx · 3 Nov`) when the reading is over 30 days old. A muted `Range for this stage` line follows the card. A system or vessel shows only its own latest lux, muted. The row opens the last five readings (value, when, `Read at 20 %; the lamp is at 30 % now` when a lamp changed, `Delete` asking once in place) with `Log light`; `Log light` is also one plain row in a plant's `More care`, the system and vessel `⋯` menus, and a link-button in an area's heading, never a tile.

### 4.3 Collapsible disclosures & inline card buttons
- **Plain `<details>` disclosures:** Standard collapsible sections (`.fieldset`, `.notify-more`, `.disclosure`, `.gear-fold`, `.use-pick-rest`, `.fb-details`) automatically get a trailing CSS-mask chevron that rotates `180°` when open (declared in `web/src/styles/base.css`). Any new plain `<details>` class must be added to that `:where(...)` list instead of hand-drawing another marker.
- **Card-framed & custom disclosures (`Bottles` on phone, `Stopped using (N)` on Room, `Money so far` breakdown):** Frame standalone secondary disclosures inside a bordered card (`background: var(--surface); border: 1px solid var(--edge); border-radius: var(--radius); overflow: hidden;`) with a full-width summary/button row (`min-height: 46–48px`, label left, count + rotating `<Icon name="down" size={16} />` right) and a `--line` top border on the expanded body. **Never** leave naked floating green text or bare `<summary>` text dangling underneath a card.
- **`Fold`** (`components/Fold.tsx`, a `<details>` framed as a card) takes a `className`: `fold-flat` has a framed summary whose body is ordinary page sections (`About this plant`); `fold-form` pads its fields and puts the note under the label on a phone (`More details` in Add plant).
- **Secondary buttons inside cards:** actions such as `+ Opened a new one` are a plain button (§2.2) as wide as its text, never a full-width slab inside a content card.

### 4.4 Tile grids on phone
- Adjacent groups of quick-action tiles that form one visual grid (e.g. `<CareTiles>` + `<div className="tiles">` on phone `Plant` detail) must be wrapped together in `.stack-tight` (`gap: 8px`) so the gap between the two groups matches the `8px` gap inside `.tiles`. Never leave them as bare siblings inside `.page.stack` (`gap: 16px`).
- `CareTiles` flows plant and pot care scopes into one grid (keeping a separate headed group only for a shared system/reservoir, headed `Reservoir care` or, for a soil pot, `Pot care`), and in every two-column `.tiles` grid a lone last odd tile spans both columns (`.tiles > :last-child:nth-child(odd)`), so `More…` is never half a row with a hole beside it.
- `.tiles.tiles-3` is a row of three tiles with the icon over the label, on every width (`Note`, `Photo`, `More care` on the Plant page).
- A tile's due mark (`.tile-mark`, `8 px`) is tucked into the corner above the label's first line, so a long label never runs under it. Labels clamp at three lines.
- **Charts sit in a card on every screen:** the phone Plant page's harvest bars share one `kit-card` with their numbers (`.harvest-card`), as the wide page does. Never leave a chart bare on `--bg`.

### 4.5 Action menus (`ActionMenu`)
- A list of actions (an `Add` menu, a `⋯` menu) is a `Sheet` holding one card of `Row`s, on both widths: a bottom sheet on phone, a centred dialog on desktop. There is no anchored dropdown primitive.
- Each row has a plain title and, when it helps, a one-line muted sub-line (`Area`, `A shelf, a windowsill…`). A row that opens a page is a link; one that opens a sheet or starts a mode is a button. Destructive rows pass `danger` (§4.2).
- Choosing a row closes the menu first, then opens what it names, so two sheets never stack.

### 4.6 Photo strips & Gallery
- **One `PhotoStrip`** serves plant, seed batch, system, vessel and equipment pages: 84 px tiles, the newest 8, the photo count after the heading only while `See all N` isn't shown (up to 8; above that `See all N` carries the count and opens `/gallery?<kind>=<id>`), and a `Photo` link only where the page has no other add-photo action. Where `Photo` sits in the heading an empty strip is a card saying "No photos yet"; elsewhere (plant, vessel, equipment) the strip is hidden until there is a photo. The exception to the `Photo` link rule: a vessel's strip shows `Add photo` although its `⋯` menu has it too; the equipment strip has no link at all, its `⋯` menu (`Add photo`) is the way in. Equipment photos show only on the equipment page: its strip has no `See all` and they are not in the Gallery. A strip that is always there keeps its heading and `Photo` while the photos load (one placeholder block as tall as the strip) and when they can't (`loadErrorText`), so a photo can still be added. The strip scrolls sideways on a phone and never widens the page; there it runs to the screen's right edge, so a cut tile shows there is more. In a narrow page's wide column (the seed batch) eight tiles fill the row from edge to edge.
- **A tile opens `PhotoViewerSheet`:** the photo, `Name · when`, `From …` for a photo moved back by undo graduation, `Open …` when it was opened from the Gallery, the caption and Delete. On a phone it opens with the photo focused, not the caption field, so looking at a photo never brings up the keyboard (the Gallery picker's search field likewise); on a wide screen the field has the focus.
- **Gallery** (`/gallery`, listed next to Activity): one filter control, `All photos` with a down arrow, or a removable chip once a kind or one thing is picked (a long name shortens inside the chip, its `✕` stays on screen; the line goes when there is nothing to filter); the picker sheet has kind segments (All, Plants, Batches, Systems, Vessels) and rows. Photos sit under month labels in the group-label style with the whole-month count, 3 across on a phone and 6 on a wide screen, and `Show older` is a plain button like Activity's. Changing the filter keeps the photos on screen, dimmed, until the new ones arrive (§1.4). Dropping the filter moves the keyboard's focus to `All photos`.
- **Node and product photos** stay out of the Gallery too. The node page (no `⋯` menu) keeps the strip below Sensors with `Photo` in its heading (a removed node shows the photos it has, without `Photo`); the product page hides it until there is a photo and has `Add photo` among its actions.

---

### 4.7 Search fields on list pages
- A list page with enough on it to look through (Plants always; Spaces from `4` rooms, areas, systems and trays together) has one quiet search field right under the header, in `.plants-toolbar` > `.search-field`: the `search` icon at the left, a `type="search"` input with the page's own placeholder (`Search plants`, `Search spaces`) and a close button once something is typed. Nothing else sits in the row, and a page with little to search shows no field.
- It matches by name and by other name, ignoring case and accents, with the helper behind Search (`searchAll`). On Spaces the typed words replace the room panels with a flat list of results (rooms, areas, systems and trays; `.search-hit` links, the name, its room, and a muted `Also called …` line only when an other name matched); clearing the field brings the panels back. Nothing found says so in one muted line. The field is on phone and wide alike.

## 5. Responsive Layout & Alignment Rules

### 5.1 Single-column grouped lists (desktop)
- Pages that list grouped records of varying group sizes (`Plants`, `Propagate › Seeds`, `Propagate › Vessels`, `Spaces › Shelf`) use a **single centred column** (`max-width: 920–960px` on desktop; `1120px` on Propagate, all its tabs).
- `Propagate › Vessels` groups its vessel panels under room · area labels in the §3.3 label style (`Grow room · Top shelf`, or just the room when a vessel has no area), ordered room, then area, then name. Each panel is the vessel's name, one meta line, its seed batches and one care pill; archived vessels go last in a card-framed disclosure (§4.3), folded.
- `Plants` groups by where a plant sits: a system or vessel with several places is a group under its own name (room beside it); a pot or jar with one place (`layout.type === "single"`) is not a group, so its plant is listed under its room's name, with the pot's name at the end of the row unless it only repeats the plant's (`Basil` in `Basil pot`). A row's second line leaves the kind out when the name already says it. The list waits for plants, systems and rooms before it draws, so groups never re-form.
- **Do not** use CSS columns or 2-column grids for variable-size item groups — CSS columns produce jagged vertical alignment across columns, and 2-column grids leave empty dead voids under 1-item groups.
- Narrow single-column detail/setup pages (`Batch`, `Packet`, `History`, `Species detail`, `Bulk add`) use `.page-narrow` (`800px`).

### 5.2 Two-column detail & overview pages (desktop)
- Standard detail ratios:
  - `3fr / 2fr` (`.system-cols`, `.plant-cols`, `gap: 24px`; `.plant-cols` stacks below `1100px`)
  - `1fr / 1fr` (`.room-cols`, `gap: 18px`, `align-items: start`)
  - `1fr / 1.2–1.35fr` (`Product`, `Costs`, `gap: 18–20px`)
- **Breakpoint discipline:** Only switch to 2 columns where both columns genuinely fit without text collision. Tables with 4 columns (e.g. `Costs` Purchases beside `Where it went`) stack until `1120px` instead of `900px` so `920px` narrow-desktop viewports never clip or collide.
- **Row pairing & column balance:**
  - `Node` (beside the node list, `.node-split`): `Sensors + Settings + Recent events ↔ Pot + Calibrations + Bad messages + Actions` (`.node-cols`). The two columns follow the page's own width (a container query, about `340px` each), not the `900px` breakpoint, so a narrow desktop window keeps one column. On a phone: sensors, pot, settings, calibrations, events, bad messages, actions.
  - `System`: `Spots ↔ Readings` (a system with at most 4 spots names the plant in each used one, linked), then the full-width chart panel when a reading is picked, `Care ↔ Nodes`, `(Care when there are no nodes +) Targets ↔ Money + What affects it`, `Reminders ↔ History + Photos`. Alert banners sit above all of them.
  - `Plant`: the hero ends in the **focus card** (`FocusCard`: one sentence of what it needs now and one button, `Water today`, then `Watered`). Phone: focus card, the `Note` / `Photo` / `More care` tiles (`.tiles-3`), `Coming up`, `Readings`, `Harvests`, then the `About this plant` fold (`fold-flat`: stage, `How it looks` with the newest score, kind, targets, `Where it sits`, `What affects it`, `Money so far`), `Photos`, `History`. A plant in a soil pot with a moisture probe shows `Soil moisture` in the place of `Readings`: the newest reading with its time (a date for an older one), a bar marked at the dry level and, while the probe isn't calibrated, `Needs calibrating` with a `Calibrate` link to that probe. Two columns on desktop: left `Readings`, `Coming up`, `Harvests`, `Where it sits`, `What affects it`, `About this plant`; right `Money so far`, `Photos` (only when the plant has photos), `History` (no stretch, `align-items: start`). `More care` opens a sheet of care tiles (kinds with a reminder first, the main care leading; then kinds without one; each kind once; no `Adjust pH` or `Adjust EC` for a soil pot); the `⋯` sheet holds modifiers, `Edit details`, `Move`, `Put back` and `End`, for a living plant. `Harvest` is a top button only when the species is grown for harvest and the plant has harvests or is flowering or fruiting; `More care` offers it whenever the species allows. `More care` also has `How it looks` (the 1 to 5 health score); History calls an entry `Health 4/5`.
  - `Vessel`: `What's in it + Care + Reminders ↔ What affects it + Money + History + Photos (only with photos)`. `What's in it` is one content card (seed batches, then plants; an empty vessel shows one calm empty state with `New batch`).
  - `Product`: `Shelf ↔ Recent uses`, then `Dose ↔ Bottles`.
  - `Room` with areas: one group per area, then `Not in an area` (left) ↔ `Equipment` + `Money` + `Racks` (right). On phone the groups come first and `Equipment`, `Money` and `Racks` follow as three `.room-fold` disclosures under `About this room`. See §5.3.
  - `Room` without areas is unchanged: racks + `Free-standing` + `Propagation` (left) ↔ `Money` + `Equipment` + framed `.gear-stopped` disclosure (right), using uniform `.section-h` headers and `align-items: start` so top baselines align cleanly and the right column closes with a matching bordered card rather than dangling text.
- **Stretch rule (critical):**
  - **DO** stretch matched single-content cards in a paired row (`Dose ↔ Bottles`, `Spots ↔ Readings`) so their bottom borders meet cleanly.
  - **DO NOT** stretch a variable-height list card (`Recent uses`, `Equipment`, `Plants`) to match a taller neighbor — stretching a list card creates an ugly blank void below its last row. Use `align-items: start` on rows containing a list card.
- **Conditional empty-cell guard (critical):** Never render a paired 2-column top row unless **both** left and right slots actually render content. Always guard the split wrapper on both conditions (for example `batchesBlock && hasMoney` on `Vessel`; and omit pairing `Dose ↔ Bottles` when `DoseCard` returns `null` for piece-based products) so absent optional cards fall back cleanly with zero empty column gaps.

### 5.2.1 The equipment page (`/equipment/:id`)
- A detail page like Product: top bar back to the room, `.page-head` with the name, `Light · <room>` and an `Edit` button that opens the equipment sheet (a stopped one also shows `Using it again`). Sections, each a `.section-h` outside its card: `Now` (dim level or speed, schedule with its hours, thermostat, `Uses` with `≈ 41 W` and how it was measured, and on a phone `Reaches`), `Readings` and `This month`. A movable heater (not whole-room, not stopped) shows a `Warms now` card with `Move` in place of `Reaches`, on phone and desktop.
- `Readings` is a heater's probe list with `Log` (shown even when empty) or a light's newest lux at each place it reaches with `Log light`; it is left out for a light with nothing read yet and for every other kind. `This month` (kWh a day, kWh so far and what it cost) follows the Costs extra.
- `Upkeep` follows `Now` (and so leads on a tool, which has no `Now`: it draws no power and reaches nothing). It shows for a tool always and for other equipment once it has a reminder. Each row is a care icon, the kind (`Calibrate`, `Clean`, `Check` or the reminder's own words) with two sub-lines (`Every 14 days · due Fri`, then `Last done 2 Dec` or `Never done`), an `Edit` link and a `Log` `.button-soft`; a stopped piece shows the rows dimmed with no buttons. The heading's `Add` link opens the reminder sheet. A tool with no reminder yet shows a short empty card with three chips (`.chip-button`): `Calibrate every 14 days` and `Clean every 30 days` create the reminder at once, `Other…` opens the reminder sheet with Custom chosen.
- `Photos` is a `PhotoStrip` (§4.6): after `Readings` on a phone, top of the right column on a wide screen. A `⋯` menu beside `Edit` (in the top bar on a phone, in the header on a wide screen; not on a stopped piece) holds `Add photo` and `Add reminder`.
- Phone: one column. Desktop: two (`.equipment-cols`): `Now`, `Upkeep` and `Readings` left, `Photos`, `This month` and `Reaches` (links to what it lights) right. Equipment rows on the room, system, vessel and plant pages are links to this page; adding equipment still opens the sheet.

### 5.3 Areas on the room page
- A room with at least one area groups its systems and vessels per area, in the area's `sort` order, then `Not in an area` last (only when it has items). A room without areas keeps today's layout.
- **Area heading:** a `.section-h` outside the card with the kind icon (`area_shelf`, `area_table`, `area_windowsill`, `area_floor`, `area_other`; `area_none` for `Not in an area`), the name, a muted count on the name's baseline, and an `Edit` link-button at the end. Each group is one list card. Icons come from `components/icons.tsx`.
- **Equipment heading:** the room's `Equipment` section (desktop, and a phone room without areas) follows the area heading: the name, its muted total (`4 devices · 87 W`) right beside it on the name's baseline, and `+ Add equipment` alone at the end, so the right column's actions line up with the left column's `Edit` links. Where the row is too narrow for one line (small phones), the total drops under the name; the name and the link never break.
- **No filters.** There are no area chips or `?area=` query. A link to `/places/<room>#area-<id>` scrolls to the group (each group carries `id="area-<id>"`); the Activity page uses it for area entries. The heading stops below the sticky top bar (`scroll-margin-top`), and `useHashScroll` repeats the scroll while the page slides in and fills up, until the grower touches the page.
- **Select mode** (`⋯ › Move things to an area`): system and vessel rows get a leading checkbox (`.select-row`) and lose the chevron, and the whole row is the tap target; each group heading's `Edit` becomes `Select all` (an area with nothing in it shows neither); the header's `⋯` and `+ Add` step aside, and the phone's `About this room` folds are hidden. A pinned `.select-bar` (`3 selected`, `Cancel`, `Move`) sits directly above the bottom nav on phone and at the bottom of the content pane on desktop. `Move` opens a sheet with the room's areas, `No area` and `New area…`; it needs a connection (area and move writes never join the offline queue), so offline the button is disabled with a muted "needs a connection" line under it.
- Area kind icons also appear on the area sheet's kind tiles, the move sheet's options and the Propagate group labels (§5.1).
- On desktop the right column is `Equipment`, `Money`, `Racks` (a rack has no page, so its rows have no chevron). On phone they sit after the groups as three `.room-fold` card-framed disclosures (§4.3) under `About this room`.

---

## 6. Dialogs, Sheets & Forms

### 6.1 Dialog vs. Subpage policy
- **Dialog / Sheet:** Focused create, log, edit, or state-change flows launched from a list or detail view (`Quick log`, `Move`, `Harvest`, `Reading`, `Care log`, `Add plant` (a narrow dialog: `What is it?` with kind chips and `Not in the list`, `Its name`, `Where it lives` as stacked radio cards `.start-homes` and a room chip row `.start-chips`, then `More details`. Before anything is typed the chips are the kinds already grown; Enter picks the first chip; text that is typed but not picked gets a line under the box saying to pick one, or that nothing matches. `Not in the list` opens the short new-kind form as a second step in the same dialog (title `New plant kind`, a `‹ Add plant` back control, footer Back and Add kind): a name, `What is it like?` (four `.kind-card` radio cards that fill in the care), water every, light, grows in, and `More details`. The cards keep each line on one line: they tighten below `390 px` and stack in one column below `350 px`, so a description is never cut or wrapped. Wide screens pair water every with grows in; in a phone sheet Back and Add kind share one footer row (`.kind-foot`). Under `More details` the icon and the stages are plain labelled groups, not cards inside the fold, and `Care per stage, pH and EC` opens to one card of stage rows (`.kind-stages`); its `All stages` row holds only pH, EC and water temperature (and is left out for soil), because the form above already has the rest. While Add kind is greyed out, a line under the form names the field by its label and what to change (`problemText`), never a key. Grows in starts on water when the plant goes to a spot in a system that holds water, else on soil. Escape, the scrim and Close on this step go back to the first step; only the first step closes the dialog. Add kind returns to the first step with the kind picked, focus on the plant's name, and nothing typed lost. The `/plants/new` page has the same step in place (its heading becomes `New plant kind`, Back and Add kind under the form). A wish's own `Add “…” as a new kind` hint still goes to the new-kind page and back. `Somewhere I already set up` is left out on an install without a room. On a phone the `.start-chips` chips are `--tap` high), `Add product`, `Opened a new one`, `Equipment`, `Purchase`, `Range`, `Graduate`, `Wish`, `Add node`, `Targets`, the phone `Chart` sheet, confirmations).
- **Subpage:** Navigable entities with their own URLs or multi-step/bulk geometry flows (`Bulk add`, `New system`, detail pages, `Settings`).

### 6.2 Sheet & Dialog chrome contract
- **Flex layout:** Pinned `.sheet-head` → scrollable `.sheet-body` → pinned `.sheet-foot`, through `Sheet`'s `footer` prop or `<SheetFooter>`.
- **Head:** the title at the left, one `×` at the top right that always says `Close`. A step dialog has its way back above the title.
- **Foot:** the main button comes first and takes the space left, then the ways out. That goes for `Next` before `Back` too. A form in a dialog always has its `Save` in the foot (`SaveForm` does it). A menu has nothing to save, so it has no foot.
- **Cancel:** a form or a picker has none: its `×` closes it without saving. A question has one (`Cancel`, or `Keep` where that says it better), and so does something already running (`End test`), the same on a phone and on a PC. A form that stands open on a page, with no `×`, has one too.
- **Finished:** a dialog that is done shows only `Done`.
- **Ending or removing** takes two steps: a plain button first, then the question with the one red button (`Confirm`). The red button never takes the place of the plain one, so a double tap can't answer the question.
- **Pick sheets (`onDone`):** Sheets that pick a value (`TimeField` wheels, `DateField` calendar) pass `onDone`: `Done` is the main button in the foot, on a phone and on a PC. Closing by Escape, the scrim or `×` cancels without applying. An explicit `footer` prop wins over `onDone`'s own foot.
- **Empty footer rule:** Both `.sheet-foot:empty` and `.dialog .sheet-foot:empty` **must** be `display: none` (declared *after* `.dialog .sheet-foot` so specificity never overrides it). Instant-pick sheets with no footer buttons (e.g. `RangeSheet` presets) must never display a stray bottom divider.
- **No vestigial sticky footer hacks:** Because `.dialog` is a flex column with `overflow: hidden` and a flex-pinned `.sheet-foot`, never apply `position: sticky` to `.dialog .sheet-foot`.
- **Keyboard & focus trap:**
  - `Escape` closes the topmost sheet; `Tab` and `Shift+Tab` trap focus inside the panel.
  - **Both** forward `Tab` and `Shift+Tab` must re-enter the panel (`firstEl` / `lastEl`) whenever `!panel.current.contains(document.activeElement)` (e.g. after an inline input unmounts on Enter/Escape).
  - When `SaveForm` portals its submit button into `<SheetFooter>` (`renderLayout`), keep the hidden `<button type="submit" hidden tabIndex={-1} aria-hidden="true" />` inside `<form>` so pressing Enter in any text/number input still submits.
- **Avoid desktop scrollbars on creation forms:** At `1440×900`, pair short fields side by side on desktop (`Container size + Unit`, `Dose + Different dose per stage`, `Watts + Hours`, `In use since + Price`, `What + Amount`, 2-column radio cards for 2-option choices) so standard forms fit in the dialog without scrolling.

- **Check before undo (`UndoSheet`):** an Activity entry's details offer `Undo this`, and `Undo all N` when more was changed together, or say in plain words why not. The sheet lists `What will change`, `What stays` and `Can't be undone` (each with why, what to do and a link) before the one confirm; with nothing to undo it has no confirm, only `Close`. An undone entry is struck through **and** badged `Undone` or `Partly undone`, and the two entries link to each other.

### 6.2.1 Area sheet and equipment sheet
- **Area sheet** (add and edit): `Name *`, then `Kind` as selectable tiles (Shelf, Table, Windowsill, Floor, Other; each a `44 px`-high-or-more tile with its icon, Shelf preselected on a new area): one row of five from `520 px`, three then two filling the row on a phone. Edit adds `Delete area`, a plain button that opens an in-place ask inside the sheet (the question in bold, what happens to its things, then the red `Delete` and `Cancel`) instead of a second dialog.
- **Equipment sheet:** five fields show first: `Name`, `What it is`, `Watts`, `Hours per day`, and `What it reaches` (a two-way `Segmented`, `The whole room` / `Picked places`; picked shows the room's areas as checkboxes, then a `Single pots and trays` fold for hand-picks). Everything else (`Beside it, not under` for lights, room, rack, power, price, date, notes) lives under one `More` fold so Add equipment fits `1440×900` without a scrollbar. Choosing `Tool` as the kind hides `Power` (and so watts and hours), the level and schedule and `What it reaches`: a tool draws and reaches nothing. Choosing another kind brings them back as they were.

### 6.2.1a Log upkeep and Other names
- **Log upkeep (`UpkeepLogSheet`):** a `Sheet` titled `Log upkeep` with the equipment's name under it, opened by `Log` on an Upkeep row or by `Check` and `Other` on Today (`Calibrate` and `Clean` are one tap there and open nothing). Fields: `What` (a `Segmented`: Calibrate, Clean, Check, Other), `Slope, %` only for Calibrate (optional, 0 to 150, a plain message when it is off), `Note` (starts with a custom reminder's own words), `When` (a `DateField` defaulting to today; the day is sent only when it was changed) and the `What you used` section for a product. Done from a task, the kind is the task's and there is no note. The sheet stays open with what was typed when saving fails. It is not the care sheet: that is for readings and doses.
- **Other names:** every edit form for a named thing (room, area, system, vessel, plant, equipment, node, product, packet, kind, seed batch) ends with a folded `Other names` (`OtherNames`, a `Fold` whose summary counts them, `2 other names`), last in the form and never in an add form. Inside: the names as chips (`.alias-chip`, `34 px` high, a `30 px` remove button) and one field `Add a name`. Enter, a comma or leaving the field adds the typed name; a refused one (over 40 characters, already listed, its own name, more than 10) says why under the field in place. The form sends the list only when it changed. An other name is never printed on a card, a row or a page: it only helps Search, which shows a muted italic `Also called …` line under a result found through one of them, the search fields of the Plants and Spaces lists (the searches a phone has), and assistants.

### 6.2.2 Level and schedule, and the first-level question
- **Level and schedule** is one closed `.gear-fold` after the power fields, only for lights (`Dim level` with a number box and a slider, then `On at` / `Off at` as `TimeField`s behind a `Set on and off times` link-button), fans (`Speed` `of` the number of speeds: 2 to 10, or 100 for a percentage) and heaters (`Thermostat set to`, °C). Pumps, air pumps and other kinds have no such fold. The closed note says what is set (`20 % · 06:00–22:00`, `Speed 1 of 4`, `Set 27 °C`) or `Not set`. With both times set, `Hours a day` becomes a read-only line (`16 h (from schedule)`). Only what changed is sent; a cleared field sends `null`; changing the kind clears what the new kind lacks, with no question.
- **I measured it** is a link-button under the power fields: it opens a `Measured watts` box and `Done`; after that a small card says `Measured 41 W at 20 %` and, when the level in the field differs, `About 62 W at 30 %`, with `Measure again` to clear it. The note at the end of the section says the sum behind the cost (`41 W × 16 h = 0.66 kWh a day`) and that a change starts a new cost period.
- **First-level question:** when equipment that already has watts is given its first level, a card under the section asks `Is 40 W what it uses now, at 20 %?` with a two-way `Segmented` (`Yes, at 20 %` / `No, 40 W is full power`) and a line saying what each answer does. `Yes` sends the watts scaled up to full power, `No` sends them as typed; Save stays disabled until it is answered.

### 6.3 Wide master-detail dialogs (e.g. Purchase)
- Give multi-column editors adequate width (`min(1040px, calc(100vw - 48px))`) and balanced columns (`minmax(0, 1.15fr) minmax(360px, 0.85fr)`).
- Frame data tables in a rounded `--panel` container (`border: 1px solid var(--edge); border-radius: var(--radius-tile); overflow: hidden;`) with symmetric cell padding (`10px 12px`), single-line truncated pills (`white-space: nowrap; overflow: hidden; text-overflow: ellipsis;` + `title`), flush-right `.tabular` amounts, and a subtle `3px` `--accent` left bar on the selected row.
- Keep right-hand inspector panels framed (`--panel`, `padding: 16px`), pair `What *` + `Amount *` side by side, and ensure row labels/amounts never clip or wrap awkwardly.
- `Delete purchase` and `Remove line` are plain buttons as wide as their text; only the question they open has the red one.

### 6.4 Form fields, alignment, required `*` & dates
- **Controls:** `--h` high, `--r12` corners, `--outline` around them, `--field` inside, `--focus-ring` `:focus-visible` outline. Under `pointer: coarse` a `Segmented` option is `40 px` with the track's padding in its hit area (`44 px`+), and the `<Switch>` keeps its `44 × 26 px` with a `52 × 44 px` hit area.
- **Required `*` vs optional fields:**
  - Mark required inputs via the `required` prop (`.field-req::after { content: " *"; color: var(--required); }` + `aria-required="true"` on the control).
  - **Never** render `<span>*</span>` inside `<label>` (breaks Testing Library `getByLabelText("Name")`).
  - **Never** add `(optional)` to field labels or `"Optional"` as a placeholder.
- **Side-by-side input + chip rows:** Use `align-items: start` on the grid row so labels share the exact same top baseline, and set `min-height: 44px; align-items: center;` on the chip container so pills vertically centre beside the `44 px` input.
- **Side-by-side fields (`.row-2`, `.row-3`):** labels start on one line and the inputs line up even when one label wraps to two lines (`grid-template-rows: 1fr auto` on the fields).
- **Date & time fields:**
  - Time inputs always use `TimeField` (two scrolling wheels in an `onDone` sheet on phone; typed `HH:MM` numeric fields on desktop) — **never** native `<input type="time">`.
  - `DateField` marks the chosen day in an `onDone` sheet and applies on `Done`.
  - On `@media (max-width: 899px)`, hide `.date-button > .muted` (the weekday/secondary suffix) and set `.date-main { white-space: nowrap; }` inside 2-column form rows (`.purchase-phone`, `.money-two`) so `Today` or `18 Nov 2026` never wraps onto two lines. On desktop, allocate enough column width (`≥ 204px`) for `18 Nov 2026 Wed` on one line.
- **Action labels & footer button pairs:** Keep dialog footer buttons text-only and concise (`Save`, `Add`, `Move`, `Done`) when the dialog title already names the object. Keep explicit nouns on multi-entity screen headers (`Add room`, `Add system`, `Add rack`) and final destructive confirmations (`End plant`, `Delete for good`). Button rows use `.actions` or the dialog's foot, which put the main button first; labels stay on one line.

---

## 7. Numeric Steppers & Usage Rows

- **Framed `Stepper` (`Stepper.tsx`):**
  - Sits inside a `.stepper-field` (`--panel`, `1 px --edge`, `--radius` corners) with the field label top-left.
  - Display the unit **inline beside the centred value** (`18.0 L` inside `.stepper-val-wrap`, keeping `data-testid="stepper-<id>-value"` on the numeric span only and setting ``aria-valuetext={unit ? `${value.toFixed(decimals)} ${unit}` : undefined}`` on the `spinbutton`). **Never** orphan the unit far off in the top-right corner of the card.
  - Clicking or pressing Enter/Space switches to a direct numeric input.
- **Compact Settings steppers (`MiniStepper` / `DaysField` in `MiniStepper.tsx`):** Use `MiniStepper` (compact `− value +` pill) for inline Settings rows (`Data`, `Heartbeat`) and `DaysField` when desktop rows should show a typed number + unit (`Late after`) while keeping the compact stepper on phones. Reserve the framed `Stepper` above for logging forms.
- **Inline quantity rows (`UsageSection.tsx` — "What you used"):**
  - Keep `−`, `[input]`, and `+` strictly adjacent and symmetrical: `[−] [45] [+]  ml  ×`.
  - Place the fixed-width unit label (`min-width: 24px`, `--muted`) **after `+`** (before the remove `×` button) — **never** wedge the unit between the numeric input and `+`.

---

## 8. Sensors, nodes & safety (built, M5a to M5c) and patterns for upcoming milestones

### 8.1 Built in M5a & M5b
- **Charts:** uPlot on **canvas** (lazy-loaded with its CSS), coloured from the theme tokens read at draw time through `getComputedStyle` (`--accent` line, `--soft` band, `--warn` limits, `--line` grid, `--muted` text) and redrawn when `data-theme` or `data-palette` changes. The hex values in `Chart.tsx` are only fallbacks for a token that can't be read; never use them as colours. Width follows the container (`ResizeObserver`), `.tabular` readouts, the range chips `24 h · 7 d · 30 d · 1 y`, and explicit no-data and offline states. PC: a full-width panel under the readings; phone: a sheet.
- **Alert banners** (system and node pages): one `kit-card` `.alert-banners` above the page content, with **no `.section-h`** (a notice, not a section). On a phone the buttons drop under the text when both don't fit beside it, and are `44 px` tall. Warnings are muted in `--warn`; Urgent is filled in `--warn` with an `Urgent` badge. `Got it` sits inline as a button; a seen alert stays until its condition clears, without the button. A live, critical leak or safety-bus alert is the one exception in colour: its row, banner and `Urgent` badge use `--danger` (`alertDanger` in `alertWords.ts`, see §8.2).
- **Who gets what** (Settings › Notifications): a `.who-table` of destinations × categories that scrolls sideways inside its card on phone. Its `.who-toggle` is the **one place a compact switch is allowed** (`38 × 22 px` look, `44 px` hit area through `::before`); everywhere else use the shared `<Switch>`.
- **Notification test** (Settings › Notifications): a test sent to **this device** asks `Did it show up?` in its own sheet, above the switches, with `No` and `Yes` side by side; another device's test only says `Test sent`, and a failed one says why. The question takes the focus, so it is read out; `Yes` closes it and moves the focus to `Send test`, and is not remembered. `No` turns it into plain rows, most likely fix first: the phone's or browser's settings, `Install from Chrome` (Samsung Internet only) and a link to **Services**. On Samsung Internet with the app installed, `Turn on` opens the numbered setup steps first (that install never shows the permission question), and a phone that still refuses is told so in the sheet.
- **Pot node settings (MG):** a Settings page with sub-pages uses the segmented control of Propagate (`Segmented`, state in `?tab=`), and the header `+` follows the tab. Settings that save on their own (trigger, button, wake interval on a node's Pot group) are chips that save at once, with no Save button; a template editor and a custom setup keep one Save. A suggestion that asks the grower something (the dry-level card at the top of a plant) is an `.alert-card.is-suggest` (accent border on `--soft`, title in the normal text colour; the warn colouring is for warnings) with the accepting action filled and a visible, filled-soft **Not now**; never hide the decline behind a menu. A not-watched pot is one quiet `.muted .small` line at the foot of Today, never a card, task or alert.
- **Adoption & calibration wizards, status lights & config sync (M5b):** Multi-step sheets (`AdoptSheet`, `CalibrateSheet`) reuse `.wizard-steps` / `.wizard-dots` / `.step-of`, `.add-node-progress`, and pinned `.sheet-foot` actions. Node detail and Settings › Nodes reuse `.node-dot`, `[data-stale="true"]`, `.notice-warn`, `.wake-grid`, `.node-split`, and `.notify-when` / `.notify-line` (split-card at `≤ 560px`) for status-light quiet hours.

### 8.2 Safety (built, M5c)
- **Two colours, two meanings (strict):** `--danger` is only for a live leak, a safety-bus trip, `SAFE_HOLD`, a lost bus and a bus disagreement. `--warn` is for everything that needs a look but isn't water on the floor: maintenance, a test in progress, an overdue or failed monthly test, a commissioning gap, no tested Urgent channel. A leak caught during maintenance is a warning, not danger.
- **Emergency banner (`SafetyEmergencyBanner`, `.safety-banner[data-tone="danger"]`):** one non-dismissible banner at the top of Today and Safety while any safety node is tripped, in safe hold, off the bus, or a rack's nodes disagree. It names the state and its sources, and holds at most two actions: the filled `Silence buzzer (15 min)` (`.safety-btn-danger-solid`, the only filled danger button in the app) and, away from Safety, an outline `Open Safety`. The `--warn` variant of the same banner says no Urgent channel is tested yet.
- **Shield in the navigation:** `Safety` is **pinned** (in the sidebar's risen group with a `.safety-dot`, and on phone as a `shield` icon button in every tab header, §3.1) while a node moves water, an emergency is on, or Safety is in use and not all good; it is never hidden then. Otherwise it sits under More, once a node or water system exists. The dot is `--warn` or `--danger`, absent when all is well. The `--danger` dot is the one pulsing element in the app (`safety-pulse`, real state only, off under `prefers-reduced-motion`); in the emergency state the phone button also fills with `--danger-bg`. No static glow rings.
- **Safety page:** two columns above `1100 px` (`.safety-grid`, racks and monthly tests left, commissioning and the recent log right), one column below. Each rack is one `kit-card` with a `--panel` header bar (name, rack-wide action, state badge), then its rows under group labels in the label style of §3.3. Rows are `.safety-row`: a `.safety-dot`, a title that wraps instead of truncating, a muted status line, then badges and compact buttons at the end.
- **Probe rows name what they watch:** the title is the system the probe sits under, or the sensor itself for one that watches the rack (`Floor sentinel`); the sensor goes on the status line (`Leak tray 1 · Dry · Armed`). Never show an entity id or a requirement id (`WS-…`) on screen.
- **Row buttons are one family:** every compact safety button (`.safety-btn-sm`) is one size (`36 px` tall, `44 px` on a phone, `--fs-sm`, `--r-md`; the emergency banner's `Silence buzzer` alone keeps the full text size, so the urgent action stays the prominent one), and the buttons in a rack's rows share one width (`112 px`), so they line up down the card whatever they say. A row holds at most one filled button (`Silence`, `.safety-btn-danger-solid`); the others are outlines that differ in colour only: plain (`Maintenance`), `--warn` while maintenance runs (`Manage`, `.safety-btn-warn-out`) and `--danger` for the latch (`Acknowledge`, `.safety-btn-danger-out`). Badges stay pills, so a state never reads as a button. At `≤ 560 px` a row's badge stays beside its text and its buttons take the line under it: two as an equal pair, one at half the width on the right.
- **Badges only when something is off:** rows use the shared `.badge` tones (`badge-ok`, `badge-warn`, `badge-plain`, and `badge-danger` for leaks and the bus only). A healthy row shows no badge: the dot and the status line already say it. The floor sentinel keeps a plain `Never muted` badge, since it never joins maintenance.
- **Maintenance sheet (`MaintenanceSheet`):** chips for where and how long, a plain note on what maintenance does, one primary `Start …` button; once running, a `.notice-warn` with the countdown, extend chips and `End maintenance`. On a system page the same sheet opens from an outline `Maintenance` button (a `--warn` countdown while running), and the system's card on Spaces shows a `badge-warn` `Maintenance`.
- **Monthly test wizard (`MonthlyTestSheet`):** the M5b wizard primitives (`.step-of`, `.wizard-dots`, pinned `.sheet-foot`), one probe per step with its countdown in a `badge-warn`, a `.notice-warn` saying only this probe is in test mode, and a readout card that turns from dashed `--warn` to solid `--accent` when the probe triggers.
- **Developer triggers** for simulated safety nodes sit in a `--panel` strip at the foot of the rack card (`.safety-dev-strip`), only with developer mode on.
- **Touch targets:** on a phone every safety action (`.safety-btn-sm`, the rack bar's text action) and every node link row (`.safety-row-link`) is `44 px` tall. The System page's maintenance button reads `Maintenance 29:47` while running, never an abbreviation.

### 8.3 Upcoming (MG, MD, M6)

Agents implementing upcoming hardware and plugin milestones must build on these existing primitives rather than inventing parallel chrome:

- **Multi-step wizard sheets (MG probe calibration):** Reuse the M5b wizard primitives above, keeping every step within the non-scrolling `1440×900` desktop dialog height budget.
- **Sparklines (M6 side panel):** follow the chart rules in §8.1 (tokens, no fixed widths that overflow `390px`, `prefers-reduced-motion`).
- **Node liveness, staleness, battery & pending config (MG):** Reuse the `nodes.css` primitives listed in §8.1.
- **Plugins & API keys (MD, M6):** Plugins live in the desktop sidebar / Settings or a dedicated Plugins list (never adding a 6th slot to the phone bottom bar). Reuse `.key-box` one-time secret reveal for `api`/`plugin` keys, and ensure any embedded 3D plugin view keeps main-app Safety alerts and navigation visible.

---

## 9. Pre-Review Verification Checklist (Required Before Human Review)

Every agent shipping UI changes must verify **all** items below before opening a PR or asking the owner to inspect screenshots:

1. **The Style guide page** (Settings › Developer) next to the screen: same parts, same steps, same words. A new part or icon is on it.
2. **Automated checks:** `mise exec -- pnpm lint`, `mise exec -- pnpm -r typecheck`, and `mise exec -- pnpm -r test` (all workspace packages) pass with 0 warnings/errors.
3. **Visual & DOM capture** across:
   - Desktop `1440×900` and narrow desktop `920×900`
   - Phone `390×844`
   - Dark and Light mode across all 6 palettes (representative views)
   - **0** horizontal overflows (`scrollWidth > innerWidth`), **0** console/page errors.
4. **Layout & alignment inspection:**
   - Zero nested cards on detail/list pages (every section uses external `.section-h` + single `<Card>`).
   - Every content card has symmetric `16 px` padding (no cramped `4 px` `.kit-card-pad` on prose/stats/controls), and stacked cards in the same column share a matching horizontal text axis.
   - No stretched list cards with dead empty space under their final row.
   - All 2-column paired rows align horizontally AND degrade cleanly with zero empty columns when optional cards (`MoneyCard`, `EquipmentCard`, `Batches`, `WhereItSits`, `DoseCard`) are absent.
   - No awkward gaps between adjacent phone tile grids (`8 px` uniform).
   - Header controls aligned cleanly inside `.page-head-actions` (no floating mid-header pills).
   - Rooms with and without areas both look intentional (edge states, §1.4): areas, `Not in an area`, an empty room, and a room whose areas are all empty.
   - Standard creation dialogs fit `1440×900` without a vertical scrollbar; side-by-side field labels align on the same top baseline.
   - Footerless dialogs show zero bottom divider; action dialogs have a pinned full-bleed footer with working Enter-to-submit and complete forward/backward Tab focus trap.
   - No wrapped dates in 2-column phone rows; no wrapped footer button labels; no orphaned stepper units or asymmetrical `− value unit +` controls.
   - No `(optional)` suffixes; required fields show red `*` via `.field-req::after`; canonical terminology (`Spaces`, `Owned`, `Money so far`) used everywhere.
   - Every shared CSS class edited was grepped across `web/src/` to confirm zero unintended side effects on other screens/sheets.
5. **Gallery & diff hygiene:** When presenting screenshots for iterative review, put only the items changed in the latest pass under the `Fixed` tab/section (and newly added release views under `New`). Verify zero personal/deployment details appear anywhere in tracked files or commit messages.
