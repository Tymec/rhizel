# Offline queue (MC)

> **Status:** Built · 2026-11-25 · milestone MC · Historical record: code and docs/spec are the source of truth.

## Why

The app is used where the plants are, and the connection there comes and goes. Today the service worker caches only
the app's own files: offline, every page fails to load and nothing can be logged. A top-up done in a dead spot is
forgotten by the time the phone is back on Wi-Fi.

**Goals:** offline, the app opens and shows what was last loaded (Today, plants, systems, places, timelines), read
only; care logs, readings, task done / snooze / skip, journal notes and photos made offline are queued on the phone,
look done straight away, and sync in order once the connection is back; a resend can never create a duplicate;
changes that can't apply anymore are shown, never dropped.
**Non-goals:** editing or deleting offline (stays online-only, decided with the grower); syncing between two phones'
queues; background sync while the app is closed.
**Anti-goals:** an offline change silently overwriting someone else's; a log quietly lost; a second "Top up" because a
reply got lost; a page that pretends to be live when it's from yesterday.

## Approaches considered

- **(picked) A queue inside the app.** Loaded data is persisted on the phone; offline writes go into an outbox in
  IndexedDB, are applied to the cached data at once (the task leaves Today, the reading shows marked "waiting to
  sync"), and are sent in order when online. Each carries a one-time key the server remembers. The grower can always
  see what's pending. Most code.
- Rejected: Workbox background sync in the service worker. Less code, but the app never knows something is pending
  (a ticked task stays on Today until the sync), and iPhone Safari has no background sync, so replays only happen with
  the app open anyway.

## What works offline

- **Reads:** React Query's cache is persisted to IndexedDB (`@tanstack/react-query-persist-client` with an async
  IndexedDB persister) and restored at start. Kept 7 days; cleared on logout. Offline, pages render from it. A calm
  "Offline · as of 14:02" line sits in the page header (Shell) while offline; nothing else nags.
- **Queued writes** (the only ones): `POST /api/maintenance`, `POST /api/readings`, `POST /api/tasks/:id/done`,
  `POST /api/tasks/:id/snooze`, `POST /api/tasks/:id/skip`, `POST /api/plants/:id/journal`, `POST /api/photos`.
- **A logged-out phone:** a sync that gets 401 pauses the queue (nothing marked failed) and the line reads "Log in to
  sync 3 waiting"; after login it resumes. *(Builder check; designer's call.)*
- **Everything else** (edits, deletes, creating rooms / systems / plants, settings, keys): online-only. Offline, the
  shared save button (`SaveForm`) and the other write buttons are disabled with "Needs a connection"; any write that
  still slips through fails with that sentence (an `offline` error code from `apiFetch`), never a queue entry.

## The outbox

- An entry: `{ id (uuid, also the idempotency key), kind, method, path, body | photo blob + fields, at, base?,
  label, state: "waiting" | "sending" | "failed", error?, created_at }`, in IndexedDB (`idb-keyval`-style store).
  Photos keep their `Blob`.
- **When it happened:** `at` is set when the grower acts (phone clock) and sent as the body's existing `at` (care,
  readings, done, journal) or a new optional `taken_at` field for photos. The server caps a time in the future to its
  own now. The timeline shows it at that time, not at sync time.
- **What it was based on:** task actions carry `seen_at`, the time the phone last loaded that task as open (the
  query's `dataUpdatedAt`). A rule task's due moves for many reasons (learned interval, anchor, snooze, never-late
  water clamps it to today every midnight), so due drift is not a conflict; the only conflict is "it was done since"
  (below). *(Builder check; designer's call.)*
- **Snooze and skip** get an optional `at` too (tap time): snooze counts its days from that local day, skip anchors
  the rule at it. *(Builder check; designer's call.)*
- **Journal notes made offline choose their own id** (optional `id` uuid in the journal body, refused if taken), so a
  photo queued on that note can carry its owner id before either syncs; the photo entry waits for its note.
  *(Builder check; designer's call.)*
- **Sending:** when the browser says it's online, on app start, and every 30 s while entries wait, the app sends
  entries one at a time in creation order, each with `Idempotency-Key: <entry id>` and, for task actions,
  `seen_at` in the body. Network failure → stays waiting, retried later. 2xx → removed, queries refreshed.
  A refusal (4xx) → `failed` with the server's message; later entries still go (they don't depend on each other,
  except a photo on a journal note made offline, which waits for its note).
- **Optimistic view:** queued entries are applied to the cached queries (Today list, care summary, timelines) through
  the mutations' `onMutate`, and shown with a small "waiting to sync" mark until synced.
- **The "waiting" line:** in the Shell, under the page title: "3 waiting to sync" (tap → a sheet listing them, each
  with what and when). Failed ones turn the line amber: "1 didn't sync", and each failed entry has the reason plus
  **Try again** and **Discard**. Nothing is dropped without the grower's tap.

## Duplicates: idempotency keys

- New table `idempotency_key(key uuid pk, route text, status int, body jsonb, created_at)`, migration `0013`.
- Each queued route wraps its work in one helper, `withIdempotency(req, (tx) => …)`: with an `Idempotency-Key`, it
  opens the transaction, takes a transaction-scoped advisory lock on the key, answers the stored status and body if
  the key exists, else runs the work with `tx` and stores the key with the result **in that same transaction**. So a
  write without its key, or a key without its write, can't happen, and a second request with the same key waits and
  then gets the stored answer. Without the header it behaves as today. Services that open their own transaction today
  (`completeTask`, `logReadingWithChecks`, `addJournal`) are changed to take a `tx`; the photo route keeps writing
  its files first (an orphan file on a refused key is removed). *(Builder check: `record()` runs several times per
  transaction, so it can't be where the key is stored.)*
- Keys older than 30 days are deleted by the scheduler tick (at most once an hour). Requests without the header behave as today.
- A key reused for another route answers 422 "That key was used for something else".

## Conflicts

- **New entries** (care, readings, journal, photos): append-only, nothing to collide with. They are accepted exactly
  as an online one would be (today that includes an ended plant or retired system: no new rule for queued writes).
  If the target was deleted the server's 404 (400 for a photo's owner) marks the entry failed with that message,
  Discard / Try again. *(Builder check; designer's call.)*
- **Task actions** with `seen_at`: the action isn't applied when the task was done since: for a row task, its state
  is no longer open/snoozed; for a rule task, a maintenance entry of that kind and scope was **recorded** (created)
  after `seen_at`. Then: 409 `{ code: "conflict", message: "Water was already done by Claude at 14:12." }` (who and
  when from that maintenance entry's activity row) and nothing is written. The failed entry offers **Discard** or
  **Log it anyway** (resends it as a plain care log of that kind and scope at its `at`, without completing anything).
  Today a second done on a rule task writes a second log; with `seen_at` it can't. Snooze or skip on a task done
  since: dropped silently is not allowed either, so the same 409 applies.
- **Edits and deletes:** online-only, so they can't conflict.

## Server changes

- `idempotency_key` table + `withIdempotency` + cleanup; `seen_at` check in `completeTask` / `snoozeTask` /
  `skipTask` (optional; absent = today's behaviour); `at` on snooze and skip; optional `id` on journal; `taken_at`
  on photo upload (optional, EXIF still wins when present); a future `at` capped to the server's now in care,
  readings, done, journal, snooze, skip and photos (today it's accepted as given).
- Activity entries of a synced write keep the request's actor (the session) and get `data.queued_at` = the entry's
  `at` when it differs from arrival by more than a minute, so the log can say "logged offline at 14:02".

## Screens (mockups before building)

- The Shell line: "Offline · as of 14:02" (muted) / "3 waiting to sync" (muted, tappable) / "1 didn't sync" (amber).
- The sheet listing waiting and failed entries, with Try again / Discard / Do it anyway.
- A queued row on Today and a queued entry on a timeline with the "waiting to sync" mark.
- A disabled save button with "Needs a connection".

## Tests

- Server: same key twice → one row and the same answer; concurrent same key → one row; key reused on another route →
  422; key stored only when the write commits (a refused write stores nothing, so a fixed retry can go through);
  a task done after `seen_at` → 409 with the who/when sentence and nothing written; cleanup after 30 days; future `at`
  capped.
- Web: offline log → shows at once with the mark → online → sent once with the key → mark gone; a lost reply then a
  resend → one entry (server mock answers the stored body); a 409 → failed entry with the sentence, Discard removes
  it; edits disabled offline; the persisted cache renders a page with the network down; logout clears cache and
  outbox (after asking if entries wait).

## Left to the builder

The IndexedDB helper (a tiny dependency or ~50 lines), the persister settings, exact wording beyond the sentences
above, which buttons besides `SaveForm` need the offline disable, and how the optimistic updates are shared between
the online and queued paths.
