# Seed stash (MH)

> **Status:** Built · 2026-11-25 · milestone MH · Historical record: code and docs/spec are the source of truth.
> Since 2026-11-29 assistants can add photos to plants, batches and systems ([Photos through the assistant](2026-11-29-assistant-photos-design.md)); packet photos stay app-only.

## Why

Seed packets live in a drawer, and what's in them lives in the grower's head: how many are left, how old a packet
is, whether it came up well last time. Today a seed batch only has a free-text "seed source", so none of that
adds up. MH puts the packets in the app, next to the batches sown from them, so the grower can see what they
have, what should be sown before it gets too old, and how each packet has done.

It is the same idea as the rest of Propagate under another name: packets are things you keep, batches are what
you sow from them.

**Goals:**
- A **Seeds** tab in Propagate listing packets: species, cultivar, where from, packed and/or bought date, seeds
  left (or used), notes and a photo.
- Sowing a batch can take its seeds from a packet. Packets with an exact count go down, and the batch remembers
  its packet.
- Each packet shows its germination rate from the batches sown from it.
- Packets that should be sown soon (or are getting old) come first and say so.
- Assistants (MCP) can do everything here that the grower can, except photos.

**Non-goals:**
- Seeds per gram or weight tracking. A note covers "0.1 g, ~3200/g".
- Sowing calendars or season hints (sowing months per species).
- Seed saving from your own plants (harvested seed as a new packet). That can come later as an origin.
- Shopping lists or reorder reminders.
- Germination tests on paper towels as their own entity. A small batch in a vessel already covers that.
- Packet prices. They come with Costs (roadmap MF): price per packet → cost per seed, batch and plant.

**Anti-goals:**
- Judging seeds by one bad batch. A poor batch can be the grower or the room, not the packet, so a germination
  rate never triggers a hint on its own.
- A seed count that silently drifts or goes negative.
- Forcing a count. Many packets don't say how many seeds they hold.
- Breaking or rewriting existing batches. Old batches keep their free-text source, untouched.

## Approaches considered

- **(picked) A stored count that sowing subtracts from.** An exact packet stores "seeds left". Sowing subtracts in
  the same transaction. Changing a linked batch's sown count moves the difference. A recount is an edit, and every
  change shows in Activity. This matches how the rest of the app works: a number the grower can always correct,
  with Activity as the record.
- Rejected: **a running tally worked out from batches** (start count, minus batches, plus corrections). It never
  drifts, but every recount, lost seed or gift needs a correction entry and a screen for it. That's too much
  machinery for a drawer of packets.
- Rejected: **link only, no counting.** Least work, but it drops the roadmap's "the count goes down".

## Packets

### What a packet holds

| Field | Notes |
|---|---|
| species | Required, from the species list (user species allowed). |
| cultivar | Optional ("Habanada", "Lemon Drop"). The packet's name in lists is `cultivar` or else the species' common name, and the species shows under it. |
| source | Optional free text: where it came from ("Seed swap", a shop, "free with order"). |
| packed_on, bought_on | Optional dates. Either, both or neither. |
| count kind | `exact`, `approx` or `unknown`, chosen when adding. |
| count | `exact`: seeds left now. `approx`: the approximate number the packet held when added (information only). `unknown`: none. |
| used up | A date, set by the grower ("Mark used up") or implied by an exact count of 0 (below). |
| notes | Optional free text. |
| photo | Through the existing photo system (owner type `packet`). |

### The three kinds of count

- **Exact** ("8 seeds"): sowing from it subtracts. The packet shows **"5 left"**. When it reaches 0 it counts as
  used up on its own. Nothing is stored for that; it's derived from `count = 0`. If a linked batch's sown count is
  later lowered, the seeds come back and the packet is in use again.
- **Approximate** ("about 320"): the number never changes. The packet shows **"about 320 · 45 used"**. Sowing only
  adds to "used".
- **Unknown**: the packet shows **"45 used"** (or "Not sown from yet").

"Used" is always the sum of `sown_count` over the batches linked to the packet. It's computed, never stored.

An exact packet refuses a sowing larger than what's left ("Only 5 left in this packet"). If the count is wrong, the
grower edits the packet first. The grower can also switch a packet's kind when editing (say an approximate packet
gets counted). The new count is whatever they enter.

**What each batch took (builder's call, so counts can't drift).** Each linked batch stores `packet_taken`: how many
seeds it actually took from the packet's exact count. A sowing from an exact packet sets it to the sown count, and
one from an approximate or unknown packet sets it to 0. Every later count change works through it (see Batch
edits), so a batch can only ever give back what it took. Switching a packet from approximate to exact can't then
"return" seeds that were never subtracted.

**Editing a packet.** The cultivar, source, dates, notes, kind and count can always be edited. A batch keeps the
cultivar it copied when it was sown; editing the packet doesn't rewrite its batches. The species can be changed only
while no batch links to the packet, so a packet batch's species always matches its packet.

### Used up

- Any packet can be marked used up at any time, including an exact packet with seeds left (lost seeds, bad ones, a
  lost packet, a miscount). It records `used_up_at`.
- A packet the grower marked used up can be put **back in use** (clears `used_up_at`), in case it was a mistake.
- An exact packet at 0 is used up without `used_up_at`. "Back in use" isn't offered for it; editing the count is.
  **Used up = `used_up_at` is set, or the packet is exact with a count of 0.** Either one is enough. Putting a packet
  back in use clears `used_up_at`, but an exact packet still at 0 stays used up until its count goes up.
- Seeds given back (a batch's sown count lowered) raise the count of a packet the grower marked used up, but it
  stays used up. Only the grower's "Back in use" reopens it. An exact packet that was used up only because it hit 0
  reopens as soon as its count goes up.
- Used-up packets drop out of the main list into **"Show used up"** (like "Show archived" for vessels). They keep
  their batch history and germination rate. You can't sow from a used-up packet.

### Deleting

A packet can be deleted only when no batch links to it (a packet added by mistake). Otherwise the grower marks it
used up. Its photos go with it, as when other owners are deleted. Assistants delete only with the grower's
confirmation in an elicitation form, like other deletes.

### Age, "sow soon" and "old"

- A species gets an optional **typical seed life** in whole years (`seed_life_years`, 1–20).
- A packet's age counts from `packed_on`, else `bought_on`. With neither date, or no seed life on the species,
  there's no hint.
- **Sow soon:** from 6 months before the end of the seed life (`date + seed_life − 6 months`) until the end.
- **Old:** past the end of the seed life. It says "Old · may come up poorly" in calm wording; it doesn't nag and
  sends no notification.
- The hint never depends on germination results (anti-goal above).
- Days are counted in the Settings timezone, like everything else.

### Germination rate

- Per packet: `Σ max sprouted / Σ sown_count` over linked batches that have at least one count (same "max
  sprouted" a batch already uses for its own rate). Batches with no counts yet don't count. With no counted
  batches, no rate is shown.
- Shown as "62% came up · 3 batches". It works for all three kinds of count, because batch counts are always exact.

### Order

In use, first by hint (sow soon, then old), then oldest date first. Packets with no date come after dated ones,
then by name. Used up (when shown): most recently used up first. For an exact packet that hit 0 without being marked, the "used
up" time is the newest linked batch's `created_at`.

## Sowing from a packet

- **From the packet:** a **Sow** action on the packet opens the existing batch form with the packet chosen. Species
  and cultivar come from the packet and can't be changed on the form. The grower picks the vessel, count, date and
  pretreatment as today.
- **A new batch always comes from a packet** (grower's decision). Seeds that never came in a real packet (a
  friend's handful, seeds from a shop-bought fruit) are a packet with "Don't know" as the count. Batches sown before
  MH keep `packet_id` null and show their free-text source; they can be linked later (below).
- **From the batch form** (vessel's "New seed batch"): a required **From packet** picker at the top lists packets in
  use (name, species, what's left). Choosing one fills species and cultivar from the packet and locks them. For an
  exact packet the count field's maximum is what's left. The picker ends with **New packet**: a short inline step
  (species, cultivar, source; count defaults to "Don't know", can be set) that creates the packet and selects it,
  so ad-hoc seeds stay one flow. The species and cultivar fields of today's form go away for new batches.
- The API (`POST /api/seed-batches`) and MCP `sow_batch` require `packet_id`; `species_id` / `cultivar` /
  `seed_source` are no longer accepted on create (they come from the packet). An assistant adds a packet first
  (`add_packet`), then sows.
- The batch stores `packet_id`. The species is copied from the packet (a batch's species is required). The cultivar
  is copied too, so the batch reads the same as before. `seed_source` stays empty for packet batches, and the
  batch shows its packet (linking to it) where it showed the source.
- Server: the batch insert and the packet decrement happen in one transaction that first locks the packet row
  (`SELECT … FOR UPDATE`). Under the lock it refuses a used-up packet ("This packet is used up") and, for an exact
  packet, a count above what's left ("Only N left"). The batch isn't created then. Deleting a packet takes the same
  lock before checking for batches, so a delete and a sowing at the same moment can't both win.

### Batch edits

- Changing `sown_count` on a linked batch, under the packet lock:
  - **More sown:** if the packet is exact now, the extra comes out of the packet and `packet_taken` grows (refused
    past what's left). This works even when the grower marked it used up; it's a correction, not a new sowing. If
    the packet isn't exact, only "used" changes.
  - **Fewer sown:** the batch gives back at most what it took (`min(difference, packet_taken)`) when the packet is
    exact now, and `packet_taken` shrinks by that. Otherwise only "used" changes.
- A batch's status (done, failed) never changes the packet. The seeds were sown either way.
- A packet batch's cultivar can still be corrected on the batch (it's the batch's own copy). Its free-text source is
  hidden on the edit page and refused by the API and MCP while it's linked: the packet is the source.
- Linking or unlinking an existing batch to a packet: see "Decided with the grower".
- A batch's species can't be changed (it can't today either), so a packet batch's species always matches its
  packet.

## Species: seed life

- `seed_life_years` is added to the shared species schema as an optional integer (1–20). The species editor gets a
  "Seed life" field (years, optional, hint "How long seeds usually keep"). This applies to user species too.
- Built-in YAMLs get typical values: peppers (`capsicum-annuum`, `capsicum-baccatum`, `capsicum-chinense`) 3,
  tomato 5, watermelon 5, alpine strawberry 3, dragon fruit 1. Species usually grown from cuttings or stones
  (monstera, ficus, avocado, mixed planting, generic seedling) stay unset.
- **Builder's call, to make sure edited built-ins get it:** the built-in sync skips species the grower edited. For
  this one field it fills in `seed_life_years` when the stored data **has no such key** and the YAML has a value,
  without touching anything else (add-only). A grower who cleared it on purpose keeps it cleared, because the
  editor stores an explicit `null`. So the stored field is a number, `null` (cleared), or absent (never set).
  - In the YAML files the value is a number or left out (`null` is not used there). The shared schema allows
    `number | null | absent` for stored and edited species.
  - Species updates replace the whole document today (app and MCP `update_species`). For this field only, an update
    that **leaves it out keeps the stored value**. Sending `null` clears it. This way an older client or an
    assistant that doesn't know the field can't wipe it, and can't make the sync refill it.
  - Restore puts species back from the backup. A backup from before MH has no key, so the add-only fill runs again
    after a restore (the same function the startup sync uses), not just at the next start.

## Screens

Mockups (phone and PC) come after this doc is approved. The shape:

- **Propagate gets two tabs: Vessels | Seeds.** Vessels is today's page unchanged. The tab is remembered in the URL
  (`/propagation?tab=seeds`) so links and back work. The header's add button adds a vessel or a packet depending
  on the tab.
- **Seeds tab:** a calm list of packet rows. Each row shows the packet photo or species icon, the name and
  species, a side line with the count text ("5 left", "about 320 · 45 used", "45 used"), and a badge for "Sow soon"
  or "Old" when it applies. Below the list is "Show used up (N)". On PC the rows sit in cards in the same masonry
  columns as the other Propagate pages, grouped by species.
- **Packet page** (`/packets/:id`, like a vessel's page) has:
  - a photo
  - details (species, cultivar, source, packed/bought dates, age with the hint, notes)
  - the count line
  - the germination rate
  - the batches sown from it (rows linking to each batch)
  - actions: **Sow**, Edit, Mark used up / Back in use, Delete (only with no batches), Add photo
- **Add / edit packet:** a sheet with species, cultivar, source, dates, a three-way "How many seeds?" (Exact
  number / About / Don't know) with the number field shown for the first two, and notes.
- **Batch form:** a "From packet" picker as above. **Batch page:** "From packet: Habanada" links to the packet.
- **Species editor:** "Seed life (years)".
- Empty Seeds tab: the shared empty box ("No seed packets yet. Add the ones in your drawer.").

## Assistants (MCP)

**Standing rule (new, written into `docs/spec/04-server.md`):** every feature that lets the grower create, change
or act on data in the app ships with the matching MCP tools in the same milestone, so assistants never fall behind
the app. Settings, notifications, keys, photos and anything that moves water stay app-only, as today.

For MH:
- `find` gets kind `packet` (matches cultivar, species names, source). Several matches mean ask the grower, as for
  other kinds.
- Read tools: `list_packets` (in use by default, `include_used_up`), with the same fields and hints as the Seeds
  tab. `get_packet` adds the batches sown from it and the germination rate. `get_species` reports
  `seed_life_years`.
- Write tools:
  - `add_packet`, `update_packet` (including kind and count; a recount goes here)
  - `use_up_packet` and `restore_packet` ("back in use")
  - `delete_packet` (only with no batches, confirmed in an elicitation form)
- `sow_batch` requires `packet_id`; species and cultivar come from the packet. The "Only N left" and "used up"
  refusals come back as normal tool errors.
- `update_batch` can link a pre-MH batch (no packet) to a packet, same rule as the app (takes no seeds).
- `create_species` and `update_species` take `seed_life_years`.
- The MCP server's instructions and the tool descriptions mention packets, so an assistant asked to "sow 6
  Habanada" finds the packet first.

## Data, history and backups

- New table `seed_packet`:
  - `id`
  - `species_id` (FK species)
  - `cultivar`, `source`, `notes`
  - `packed_on`, `bought_on` (dates)
  - `count_kind` (check: exact/approx/unknown)
  - `count` (int, nullable; check: `count >= 0`; null exactly when kind is unknown)
  - `used_up_at` (timestamp, nullable)
  - `created_at`
- `seed_batch.packet_id`: nullable FK to `seed_packet`. `seed_batch.packet_taken`: integer, default 0, `>= 0`.
  Existing rows stay null and 0. The migration is forward-only and
  safe on a populated database (new table, a nullable column, no backfill).
- `photo_owner_type_check` gains `packet`. The migration drops and re-adds the check (`PHOTO_OWNER_TYPES` in
  shared).
- Activity actions: `packet.create`, `packet.update`, `packet.use_up`, `packet.restore`, `packet.delete`. A sowing
  from a packet is the existing `batch.create`, whose details carry the packet, and the packet's count change is in
  the same entry, not a second one. A `sown_count` edit that moves seeds is likewise the one `batch.update` entry,
  with the packet's before/after count in its details. Packet entries target `packet:<id>`. The packet page shows
  its batches, not an activity feed. Added to `ACTIVITY_ACTIONS` and the activity coverage test.
- Export: `seed_packets` in `EXPORT_TABLES` (CSV too). Backups pick it up through `BACKUP_TABLES`. **Insert order:**
  packets before `seed_batches` (FK). The backup round-trip test seeds a packet with a linked batch and a packet
  photo.
- Not part of the offline queue: packet writes and sowing need a connection, like batches today, and the forms are
  disabled offline.

## Changelog

One "Coming next" line for the grower, e.g. "Your seed packets live in Propagate › Seeds: what's left, how old they
are, how well they came up, and sowing straight from a packet."

## Decided with the grower

- **Linking batches sown before MH** (option A): a batch without a packet can be linked to one from its edit page
  (or `update_batch`) so it counts in the packet's germination rate. Linking takes **no** seeds (`packet_taken`
  stays 0): the drawer counts were taken after those batches were sown. Only a batch with no packet can be linked,
  and the packet's species must match the batch's. Unlinking gives back what that batch took (0 for one linked
  later) and is allowed only for batches linked later (`packet_taken = 0`), so a sown-from-packet batch can't be
  turned back into a packet-less one. Since new batches always come from a packet, this exists for the move-over.
- **A packet is required for every new batch**, with a quick "New packet" step in the batch form (above).
- **Counts:** exact / about / don't know; used up by hand at any time or automatically at 0 (exact).
- **Sow soon:** age only (seed life − 6 months), never from germination results.

## Left to the builder

- Exact component split, query keys and strings (plain labels, in `web/src/strings/`).
- Whether the packet page reuses the vessel page's layout pieces (it should, where they fit).
- Test layout, following existing propagation and MCP tests.
