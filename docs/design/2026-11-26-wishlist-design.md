# Wishlist

Status: approved with mockups (2026-11-26). Backlog item, sits next to the seed stash (MH).

## Why

Plants and seeds the grower wants but doesn't have yet live in shopping notes elsewhere (Keep, Tasks), apart from
the app that already knows their species and packets. The wishlist moves them in: a calm place to park ideas and
plans, with dates for wishes that can't happen yet (strawberry plants in spring), and an **Add as seed packet / Add as plant** action ("Got it" below) that turns a wish
into a seed packet or a plant without typing it again.

**Goals:**
- A **Wishlist** tab in Propagate: Vessels | Seeds | Wishlist.
- A wish: species (known or free text), cultivar, seeds / plant / cutting, where to get it, a link, an optional
  "from" month, notes.
- **Got it** opens the existing add-packet or add-plant form filled in from the wish. Saving it marks the wish got,
  linked to what it became. Got wishes stay in a "Got" list.
- Wishes with a month that hasn't come yet wait below the ready ones and move up on their own when it comes.
- Assistants (MCP) can list, add, update, mark got and remove wishes.

**Non-goals (decided with the grower: feature creep):** reminders or notifications when a month comes, priorities
or ranking, grouping by shop or shopping routes, prices (Costs, roadmap MF, owns money), more than one link per wish.

**Anti-goals:**
- Retyping: Got it must carry everything the wish knows into the form.
- Nagging: a wish whose month has come just moves up; no badge counts, no Today entry.
- Losing history: Got doesn't delete; remove is the only delete and it asks.

## Approaches considered

- **(picked) A third tab in Propagate.** Next to the packets wishes turn into, reuses the tab pattern
  (`?tab=wishlist`) and the header's add button, adds nothing to the nav.
- Rejected: **its own nav item.** Easier to reach, but more nav for a small list (grower's minimal taste).
- Rejected: **a section at the bottom of Seeds.** Least UI, but plant and cutting wishes don't belong under Seeds.

## A wish

| Field | Notes |
|---|---|
| species | Optional. A species from the list, **or** free text ("spider lily") when it isn't in the list. One of the two (or a cultivar) is needed, so a wish always has a name. |
| cultivar | Optional ("Little Miss Figgy", "Mara des Bois"). |
| form | `seeds`, `plant` or `cutting`. Required, default `seeds`. |
| source | Optional free text: where to get it ("a garden centre", "a friend"). |
| link | Optional URL (http/https). Opens in a new tab. |
| from | Optional month (stored as the first day of that month). "From March". |
| notes | Optional free text. |
| got | `got_at`, plus the packet or plant it became (nullable links). |

**Name in lists:** cultivar, else the species' common name, else the free text. The species (or free text) shows
under a cultivar.

**Free-text species can be linked later** by editing the wish and picking the species once it exists.

## The list

- **Ready:** no month, or its month has come (Settings timezone). Newest first.
- **Waiting:** month still ahead, soonest first. Each row says "From March" (with the year when it isn't the coming
  one: "From March 2028").
- **Got:** hidden behind "Show got (3)", like "Show used up" for packets. Most recently got first. A got row opens
  what it became.
- Row: species icon (or a generic one), name, sub line `Plant · a garden centre` (form, then source), "From March" on the
  right for waiting wishes.
- Phone: one list with Ready / Waiting group headers. PC: Ready and Waiting side by side.
- Empty: "Nothing on the wishlist. Add plants or seeds you'd like to get."

## A wish's sheet

Tapping a wish opens a sheet (dialog on PC), not a page: a wish holds too little for a page. It shows the fields,
the link as a button, and three actions: **Add as seed packet** / **Add as plant** (main, by the wish's form; "Got it" in this doc), **Edit**, **Remove** (asks first). A got wish shows
"Got on 3 Dec · Mara des Bois packet" (linking it) and **Put back on the list** (clears got, for a mistake; the
packet or plant stays).

A waiting wish can be got early: the month only decides where it sorts.

Adding and editing use the same sheet as a form. Every optional field says "(optional)" in its label; species (or a cultivar) is the only thing a wish needs. The month is a month-and-year picker with "Remove".

## Got it

- **Seeds →** the existing packet form (sheet) opens with species, cultivar, source and notes from the wish. The
  grower adds the count and dates as usual.
- **Plant / cutting →** the existing add-plant page opens (`/plants/new?wish=<id>`) with species, cultivar, notes, name
  (the wish's name) and origin `bought` or `cutting` from the wish. No parent plant is needed for a cutting from
  outside the app.
- **Free-text species:** packets and plants need a real species. The form's species field starts empty, with the
  wish's text shown ("You wrote Passiflora edulis, which isn't in your species yet") and an **Add as new species** link that opens the new-species form
  with the common name filled in and comes back. (Wishes often name a species that isn't in the list yet.)
- **Saving marks it got in the same transaction:** the packet and plant create calls take an optional `wish_id`. The
  server refuses a wish that's already got or gone, sets `got_at` and the link, and logs it in Activity. Cancelling
  the form leaves the wish as it was.
- Seed packets: Wishlist adds **no** price fields (Costs owns money).

## Server and data

- One table `wishes` (one migration, forward-only, nothing to backfill). Deleting a packet or plant a wish points to
  sets the link to null; the wish stays got.
- REST: `GET/POST /api/wishes`, `PATCH/DELETE /api/wishes/:id`, `POST /api/wishes/:id/got` (link an existing
  packet or plant), `POST /api/wishes/:id/back` (put back). `wish_id` on packet and plant create.
- Activity kinds: wish added, edited, got, put back, removed.
- In the export (`EXPORT_TABLES`) and backup (`backup/data.ts`) with a restore test.

## MCP

`list_wishes`, `add_wish`, `update_wish`, `got_wish` (mark got, linking a packet or plant the assistant added, or
already in the app: the bought monstera cutting), `remove_wish` (asks through elicitation, like other deletes).
`add_packet` and `add_plants` also take `wish_id`.

## Left to the builder

Column names, the month picker's look within the kit, strings wording, how the new-species detour returns to the form.
