# MB — Assistant (MCP) + activity log (design)

> **Status:** Built · 2026-11-24 · milestone MB · Historical record: code and docs/spec are the source of truth.
> Since 2026-11-29 assistants can add photos ([Photos through the assistant](2026-11-29-assistant-photos-design.md)); changing and deleting them stay app-only.
> Approved 2026-11-24 after a builder check, with mockups (Design canvas "Rhizel — Assistants & Activity").
> Built as two plans, in order: **MB-1 activity log**, then **MB-2 keys + Assistants + MCP**.

## 1. Intent

The owner wants to talk to Claude Code about the grow the way they'd talk to a helper standing next to the rack:
*"I watered the habanero at 9"*, *"what do I need to do today?"*, *"I added a new system, a 20 L bucket in the
bedroom on the rack, with 1 net pot for a chilli"*. Claude should act on that **through the app**, so every entry
shows in the plant's history, updates Today and goes through the same checks as a tap in the app. On top of single
actions, Claude can **walk the owner through a procedure** (setting up a new system and its leak test, the weekly
maintenance), reading our own grow guides and safety rules rather than generic internet advice. In effect, a
Rhizel agent.

The moment something other than the owner can change data, the owner needs to see **who did what, and why**. The
same need grows later: when the doser (M9) does something unexpected, like dosing 5× what it should, the owner must
be able to open the log for that time and see what caused it (a wrong setup, bad sensor values, or the assistant
doing something wrong). So the **activity log** is built first and the assistant writes into it from day one.

Client: **Claude Code on the owner's PC.** A phone client may come later. Self-hosted, home network, single user.

## 2. Goals, non-goals, anti-goals

### Goals
- **Activity log:** every change to the app's data has an entry saying who (you, an assistant, an automation, the
  system), what (action, target, before → after) and, for automations, why (the inputs behind the decision).
  Add-only. Viewable and filterable in the app.
- **"Via assistant"** is visible where entries already show (plant timeline, system history), not only in the log.
- **Assistant keys:** made, named and revoked in Settings › Assistants. Shown once. Scoped.
- **MCP endpoint** at `/mcp` inside the server, added to Claude Code once with one command. Nothing to install on
  the PC.
- **Tools** that read and write through the existing service functions (§6.3).
- **Docs as resources:** the grow guides, the water-safety spec and the build template (§6.4).
- **Guided prompts:** new system (incl. leak test), leak test result, maintenance (§6.5).

### Non-goals
- OAuth, a phone client, the general REST API with keys (MD), plugins (MD), Home Assistant (MD).
- A shared checklist engine for the app and the assistant. Prompts carry the walk-throughs for now; a node set-up
  walk-through comes with M5.
- Merging the existing `system_log` into the activity log (§5.6).
- Recording page views or reads. The log is about changes.

### Anti-goals (would make this a failure even if it works)
- **A change with no entry.** If a write can slip past the log, the log can't answer "what caused this?".
- **The assistant guesses on a write.** When a name matches more than one thing, it must ask.
- **The assistant can move water or touch safety.** Never, in any tool.
- **A leak test marked passed without the owner saying so.**
- **A noisy log.** Notification sends, test buttons and reads don't belong in it.
- **Slower app.** Logging must not make a tap noticeably slower.

## 3. Constraints

- Single user, LAN, behind the owner's HTTPS reverse proxy. Session cookie auth for `/api/` (`server/src/auth/guard.ts`).
- Fastify, Drizzle on Postgres/Timescale, zod schemas in `packages/shared`, migrations run at server start.
- Server image is distroless (no shell); anything the server reads at runtime must be copied into the image.
- Every UI string lives in `web/src/strings.ts`. New looks need a mockup and the owner's OK before they're built:
  **Settings › Assistants** and the **Activity** page.
- Committed docs carry no hostnames, owner values or personal details.
- Words follow [07 §0](../spec/07-system-model.md) (system, node, equipment, …).

## 4. Approaches

### Where the MCP lives (decided by the owner, 2026-11-23/24)
| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | Streamable HTTP MCP endpoint **inside the Fastify server** at `/mcp`, Bearer key | Tools call the same service functions as the routes; nothing to install on the PC; one thing to deploy | **Chosen** |
| B | A stdio MCP program on the PC calling a key-based REST API | Needs Node and the repo on each PC, and the REST API (deferred to MD) first | Rejected |
| C | A separate MCP container (like Apprise) | B's duplication: every tool needs a REST route first; no gain for one user on one stack | Rejected |

Apprise is a separate container because it's someone else's program; the MCP is our own code doing exactly what the
app's buttons do. Keys are designed for reuse: their scopes add `api` and `plugin` at MD.

### How the activity log is written (my call)
| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **1** | **Service functions call `record(tx, …)`** with a meaningful action ("plant.move"), inside the same transaction; the actor comes from a request-scoped context (AsyncLocalStorage). A **coverage test** walks every registered write route and fails if one leaves no entry. | Readable entries, before → after where it matters; the guarantee comes from the test, so a new route without logging fails CI | **Chosen** |
| 2 | Postgres triggers on every table write raw row diffs; the actor is passed with `set local` | Can't be skipped, but entries are raw rows (one action = many row changes), hard to read, and "why" still has to be passed in by hand | Rejected |
| 3 | A Fastify hook that logs request bodies | Not in the same transaction, knows nothing about meaning, misses background jobs | Rejected |

## 5. Activity log (plan MB-1)

### 5.1 Data
```
activity(
  id uuid, time timestamptz default now(),
  actor_type: user|assistant|automation|system,
  actor_id uuid?,            -- assistant: the key's id; automation: a rule/node id when there is one
  actor_label text,          -- snapshot: "You", the key's name ("Claude Code on PC"), "Reading check", "Daily digest"
  action text,               -- dotted, from a fixed list in packages/shared: "care.log", "plant.move", "system.leak_test", …
  target_type text?, target_id uuid?, target_label text?,   -- the plant / system / room it's about; snapshot of the name, so renames and deletes still read well
  entry_type text?, entry_id uuid?,   -- the record the action made or changed, when it isn't the target itself
                                      -- (the maintenance row, journal entry, harvest, reading, task): timelines join on this
  place_id uuid?,            -- the room the target is in (for the place filter), snapshot at write time
  data jsonb,                -- action details; for edits {changes: {field: [before, after]}} with only the changed fields
  reason jsonb?,             -- automations: the inputs behind the decision (values, ranges, rule, settings at that time)
  group_id uuid?             -- one user action that makes several entries (bulk import, graduate) shares a group
)
index (time desc), (target_type, target_id, time desc), (entry_type, entry_id), (actor_type, time desc), (place_id, time desc)
```
- **Add-only.** No update or delete route. The app user has no way to edit it. (Database-level protection, e.g. a
  trigger that rejects UPDATE/DELETE, is the builder's call; nice to have.)
- **Kept forever.** It's small (a few rows per day by hand). Included in the JSON export; not in CSV.
- Actions are an enum in `packages/shared` so the web can render each one with its own sentence from `strings.ts`.

### 5.2 Who did it: the actor context
- A Fastify hook sets the actor for every `/api/` request with a valid session: `{type: "user", label: "You"}`.
- The MCP handler sets `{type: "assistant", id: key.id, label: key.name}`.
- Background work sets its own: species sync at start, the deleted-journal purge and anything similar are `system`.
- **Nested automation.** The reading check (`checkReadingTargets`) runs *inside* the request that logged the
  reading (`care/routes.ts`, `completeTask`). It runs under a nested actor, `automation` ("Reading check"), for just
  that call (`withActor(actor, fn)` on the AsyncLocalStorage), with a `reason` (the reading, the target range and
  where the range came from). Its entries share the reading's `group_id`, so the entry sheet can show "Caused by:
  Reading pH 6.9 (Claude Code on PC)". It logs task **opens, text changes and closes**. The doser (M9) follows the
  same pattern: its decisions are automation entries grouped with what triggered them.
- `record()` with **no actor in context throws.** Tests catch a missed path.
- Existing `source` columns follow the actor: `maintenance.source` gains `assistant` (spec 04 lists
  `user|automation|node`); the builder checks the other tables with a `source` column.

### 5.3 What gets logged
Every route that changes data (≈ 60 today: places, racks, systems incl. layout, leak test and retire; plants incl.
move, stage, end, harvests, health, journal and their edits, deletes and restores; propagation; care logs, readings,
rules, task done/snooze/skip; species; photos; settings; notification destinations and push devices; assistant keys),
plus background writes that change data. **Not logged:** reads, Send test / heartbeat test, import preview,
notification sends (they have their own status in Settings), login/logout (my call: the log is about the grow; a
login trail can come with accounts if the repo goes public).

Grouping: a bulk import is one entry per plant created, sharing one `group_id`, shown as one row ("Imported 12
plants") that expands. Graduate is the same.

Undo in the app (e.g. restoring a deleted journal entry) is its own entry ("Restored journal entry"); entries are
never removed.

### 5.4 Where it shows
- **Activity page** at `/activity` (approved mockups, phone and PC). **Not in Settings** (owner: it doesn't fit
  there). Today is what to do and Activity is what was done, so: on the phone an **"Activity" button in Today's
  header** (clock icon + label); on wide screens an **Activity item at the bottom of the side nav**, apart from the
  five destinations; Ctrl+K finds it too; Settings › Assistants links to it. The bottom tab bar stays at five.
  On wide screens the list and the selected entry sit side by side (the entry in a panel on the right), like the
  Places and Propagate panels. A calm list, newest
  first, grouped by day; each row is one line ("Logged watering · DWC tote A", the actor as a small label, the time)
  and opens a sheet with the details: before → after, the reason for automations, the target as a link. Filters:
  **who** (everyone / you / assistant / automation / system), **place** (room), **date** (our DateField picker, "on
  or before"). Paged by time ("Show older").
- **Existing timelines** (plant timeline, system history, care history): an entry made by an assistant gets a small
  "via <key name>" label. The timeline queries join `activity` on `(entry_type, entry_id)` (most timeline tables have
  no actor column, and `maintenance.source` holds only "assistant", not the key's name). No new columns on the
  timeline tables.

### 5.5 API
`GET /api/activity?before=<time>&actor_type=&place_id=&target_type=&target_id=&limit=` (session auth). No write routes.

### 5.6 `system_log`
Stays as it is (it feeds the system history). The activity log records the same changes too. Merging them is a
later clean-up, not part of MB.

## 6. Keys + Assistants + MCP (plan MB-2)

### 6.1 Keys
```
access_key(id uuid, name text, prefix text, hash text, scopes text[], created_at, last_used_at?, revoked_at?)
```
- Format `rz_` + 32 random bytes (base64url). Stored as **SHA-256** (the key is long and random, so a slow hash adds
  nothing); `prefix` = the first 8 characters after `rz_`, shown in the list so the owner can tell keys apart.
- Scopes: `mcp` now. `api` and `plugin` are reserved for MD; MB rejects them.
- Revoking is immediate; revoked keys stay listed (greyed) so old activity entries still name them. Names are unique
  among keys that aren't revoked.
- `last_used_at` updates at most once a minute per key.
- Making and revoking keys is itself logged (actor: you).

### 6.2 Settings › Assistants (new look, mockup first)
- The list: name, "made 24 Nov", "last used 2 h ago" or "never", the prefix. A row opens a sheet with **Revoke**.
- **New key:** a name ("Claude Code on PC") → the key, shown once, with a Copy button and the ready command, with
  this server's address filled in from the page's own origin:
  `claude mcp add --transport http rhizel <origin>/mcp --header "Authorization: Bearer rz_…"`.
  Closing the sheet warns once that the key can't be shown again.

### 6.3 The endpoint
- `POST /mcp` (and `GET`/`DELETE` as the transport needs), registered **outside `/api/`**, so the session guard
  doesn't apply. Its own check: `Authorization: Bearer rz_…`, an unrevoked key with the `mcp` scope, else 401. **A
  session cookie alone never authorises `/mcp`.**
- If a request carries an `Origin` header that isn't this server's own origin, reject it (DNS-rebinding protection,
  as the MCP spec recommends). Claude Code sends none.
- `@modelcontextprotocol/sdk`, Streamable HTTP transport with in-memory sessions that expire (elicitation in §6.6
  needs them; fine for one process).
- `log_reading` calls the reading check itself (`addReading` alone doesn't); the builder makes the tool and the route
  share one function so they can't drift.
- `/mcp` must not be swallowed by the SPA fallback in `server/src/static.ts` (a specific route beats `/*`; a test
  proves it). `deploy/README.md` gets a line: the reverse proxy must pass `/mcp` through (generic, no hostnames).
- Every tool call runs in the assistant's actor context, so its writes land in the activity log with the key's name.

### 6.4 Tools
Names resolve to ids in one place: **`find`**. Every write tool takes **ids**, never names, so a write can't guess.
When `find` returns several matches (the two "Bedroom" rooms), Claude asks the owner which one.

Times: tools take an optional `at`: either a full ISO time with an offset, or a local `YYYY-MM-DDTHH:mm` read in
the **Settings timezone**. `whats_due` returns `now` in that timezone, so Claude can turn "at 9" or "yesterday"
into a time.

**Read**
| Tool | Does | Uses |
|---|---|---|
| `whats_due` | Today's and late tasks, grouped by place; `now` + timezone | `listTasks`, `careSummary` |
| `find` | Plants, systems, rooms, racks, vessels and **species** by name, typo-tolerant; returns id, kind, name, where | plants/places/propagation/species services |
| `get_plant` | A plant: species, stage, where, recent care, journal, health, harvests | `getPlantView` + logs |
| `get_system` | A system: type, status (incl. waiting for a leak test), spots and plants, latest readings, targets, due tasks | `getSystemView`, `latestReadings`, `systemTargets` |
| `list_places` | Rooms → racks → systems, with plant counts | places services |
| `recent_activity` | The activity log, filtered like the page | §5.5 |

**Write**
| Tool | Does | Uses |
|---|---|---|
| `log_care` | Maintenance on a plant or system (watered, topped up, changed water, cleaned, …), optional `at`, note, data | `addMaintenance` |
| `log_reading` | pH / EC / water temperature on a system or plant; runs the target checks (may open an adjust task) | `addReading` |
| `complete_task` / `snooze_task` | Finish a task (optionally with the care entry it implies) / snooze it N days | `completeTask` / `snoozeTask` |
| `add_reminder` | A one-off task ("check the leak test on Thursday") | new service: one-off tasks (`task.source = one_off` exists in the schema, no create function yet) |
| `add_journal` | A note on a plant | `addJournal` |
| `set_stage` | "the basil is flowering" | `setStage` |
| `log_harvest` | Count and/or weight | `addHarvest` |
| `create_location` | A room | places service |
| `create_system` | A system in a room (optionally on a rack): type, container, layout | `createSystem` (same validation as the app) |
| `add_plants` | One or more plants into a system's spots or a vessel; the species comes from `find` (Claude asks when it's unclear) | `createPlant` + `assertPlaceable` |
| `move_plant` | To another spot, vessel or "not placed" | `movePlant` |
| `record_leak_test` | Mark a system's leak test passed (§6.6) | `recordLeakTest` |

**Added later (UI parity, so an assistant can enter a real inventory):**
| Tool | Does | Uses |
|---|---|---|
| `create_vessel` / `update_vessel` | A jar, tray, glass or pot in a room; rename, move room, change medium, archive | `createVessel` / `patchVessel` |
| `sow_batch` / `record_batch_counts` / `graduate_seedlings` / `close_batch` | Seed batches, past dates allowed | `createBatch` / `addCount` / `graduate` / `setBatchStatus` |
| `create_species` | A user species when none fits (Claude asks the grower about targets first) | `createSpecies` |
| `update_plant` | Name, cultivar, species, acquired date, parent plant | `patchPlant` |
| `open_health_issue` / `resolve_health_issue` | A health issue on a plant | `addHealthIssue` / `resolveIssue` |
| `update_health_issue` | Correct an issue's name, kind, severity, note or start | `patchHealthIssue` |
| `add_care_rule` / `update_care_rule` | Repeating reminders on a plant, system or vessel; change the interval or turn one off | `createRule` / `patchRule` |
| `skip_task` | Skip a task this time | `skipTask` |
| `add_treatment` / `log_health_score` | A treatment on an open issue; an overall 1–5 score | `addTreatment` / `addHealthScore` |
| `update_location`, `create_rack`, `update_rack`, `update_system`, `change_layout` | Room, rack and system edits | `patchLocation`, `createRack`, `patchRack`, `patchSystem`, `changeLayout` |
| `update_species` | Replace a species document (built-ins become "edited") | `updateSpecies` |

Read tools added with them: `get_care` (a scope's reminders with rule ids), `history` (a timeline with entry ids,
newest first) and `get_species` (a whole species document). `list_places` also lists each vessel's active seed
batches.

**Confirmed tools.** Deleting a care log, reading, journal entry, harvest, health score, treatment or empty room,
retiring a system and ending a plant are available, but each one first asks the grower through an MCP
elicitation form that the server sends itself ("Delete the reading pH 6.8 on Tote from 12 Nov? This can't be
undone."), and acts only on an explicit yes. A client without elicitation is refused: unlike the leak test there
is no quoted-words fallback, because the model could write the words itself. So an assistant running with
automatic tool approval still can't delete anything on its own. These tools carry `destructiveHint`.
`restore_journal_entry` needs no confirmation.

**Never exposed:** anything that moves water or runs pumps (none exists yet; the rule holds when nodes come),
safety acknowledgements and maintenance mode, photos (an assistant can't see them), settings (a timezone change
moves every due date), notification targets and keys (where a prompt injection could redirect alerts or mint
access). These stay in the app.

Errors come back as tool errors with the app's own message ("That spot already has a plant", "Retired systems can't
be changed"), so Claude can explain them.

### 6.5 Resources and prompts
**Resources** (read-only markdown, served from files copied into the image): the grow guides (`docs/grow/*.md`),
the water-safety spec (`docs/spec/06-water-safety.md`), the build template (`docs/build-template.md`) and the
glossary (07 §0). The Dockerfile copies them; a test checks every listed resource exists in the built image layout.

**Prompts** (Claude Code shows them as `/mcp__rhizel__<name>`):
- `new_system`: asks what the system is and where, checks the container against the build template and the
  safety rules (tray size, fill line, trays on the rack), creates it, then starts the leak test: explains the 48 h
  paper-towel test (WS-VER-01) and adds a reminder for when it's due.
- `leak_test_result`: for a system waiting on its test: asks the owner, step by step, what they saw; records it
  only per §6.6.
- `maintenance`: the weekly round: what's due, what's late, readings to take, guided by `docs/grow/03-maintenance.md`.

### 6.6 The leak test rule
Recording a passed leak test moves a system from "commissioning" to "active", which lets plants in. It's the main
safety gate, so:
- `record_leak_test` succeeds only after the owner confirms **in the chat** that the test passed.
- **When the client supports elicitation** (it says so when it connects), the server asks the owner directly through
  an MCP **elicitation** form, which the model can't fill in for them: "Did the 48 h test on <system> pass: no damp
  spots on the paper towels and the level unchanged?" Yes → recorded. No or cancel → not recorded. **The quoted
  fallback below is then refused**, so the gate can't be bypassed by the model typing a quote.
- **Only when the client doesn't support elicitation:** the tool requires `owner_confirmation`, the owner's own
  words, quoted. The entry stores them, and the tool description tells Claude to ask explicitly and never infer a pass.
- **`own_alarm`** (an off-rack system has its own water alarm, required by `recordLeakTest`) is a second statement by
  the owner, so it goes into the same form (or the same quote) as its own yes/no; the model never sets it alone.
- **`passed_at`** may be given ("it finished yesterday evening"), but not in the future and not before the system
  was created; default now. It's shown in the form.
- The activity entry is marked as made by the assistant, with how it was confirmed and the answers in `data`.
- Elicitation needs a server → client request, so the transport keeps **sessions** (in memory; one process).

## 6.7 Later: claude.ai and the Claude phone app (not in MB)
The tools don't change; how they're reached does. claude.ai and the phone app call a custom connector **from
Anthropic's cloud**, not from your PC, so two things are needed: (1) the server reachable from the internet over
HTTPS (e.g. a Cloudflare Tunnel, already a "later infra option" in the app v1 design), and (2) **OAuth** per the MCP
auth spec, with the app's own login as the sign-in page, since a hand-pasted key isn't how those connectors log in.
Medium work, mostly auth; the bigger choice is exposing the app publicly. MB keeps it easy: the actor context takes
any kind of credential, and keys are one kind of it. Fits MD, or the "if the repo goes public" list.

## 7. Testing
- **Coverage test** (MB-1): enumerate every registered `POST/PUT/PATCH/DELETE` route, call each with a valid
  minimal body, assert exactly the expected activity entries appear (or that the route is on the short
  "not logged" list in §5.3). A new route without logging fails CI.
- Actor tests: session → `user`; MCP key → `assistant` with the key's name; reading check → `automation` with a
  reason; `record()` without an actor throws.
- Keys: shown once, hash only stored, revoked key → 401, wrong scope → 401, cookie without key → 401, foreign
  `Origin` → rejected.
- MCP: the SDK's client against the real server in tests: list tools, call each, check the data and the activity
  entry; `find` with two "Bedroom" rooms returns both; `record_leak_test`: elicitation yes → recorded, no/cancel →
  not; a client with elicitation sending a quote → refused; a client without it and no quote → refused;
  `own_alarm` only through the form or quote.
- Reading check: a reading by the assistant that breaks a target gives a `user`/`assistant` reading entry plus an
  `automation` task entry in the same group, with the reason.
- Web: Activity page and Assistants section like the other pages' tests.

## 8. Decided, and left to the builder
**Decided with the owner:** approach A; Claude Code only, Bearer key, no OAuth; the activity log with
user/assistant/automation/system and "why" for automations; the tool list incl. `snooze_task`, `set_stage`,
`log_harvest`; leak tests via the assistant only after the owner confirms in the chat; resources + guided prompts;
node walk-throughs at M5; keys reusable for MD.

**My calls (owner can override):** §4 approach 1 for logging; the reviewer's points (2026-11-24): elicitation-only
when the client supports it, `own_alarm` and `passed_at` in the form, species and racks in `find` (no species
creation by the assistant), the nested "Reading check" actor grouped with its reading, timelines joining activity by
entry; login/logout not logged; kept
forever, JSON export only; ids-only writes with `find` as the single resolver; `recent_activity` and `add_reminder`
as extra tools; SHA-256 for keys; revoked keys stay listed; `system_log` stays.

**Left to the builder:** the exact action list and its sentences; how each route reports before → after; the
`find` matching method (trigram, `ILIKE`, or in memory: it's a small dataset); the Origin check behind the proxy
(compare with the request's own host, `trustProxy` as the server has it); key hashes left out of the export;
database-level add-only protection; paging details.
