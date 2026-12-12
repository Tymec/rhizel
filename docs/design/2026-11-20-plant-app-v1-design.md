# Rhizel app v1 — Plant manager (design)

> **Status:** Built · 2026-11-23 · milestone MA (released in 0.1.0) · Historical record: code and docs/spec are the source of truth.
> Notifications: the "Daily digest, Alerts, or Everything" choice became five categories in M5a ([design](2026-11-28-m5a-sensors-design.md)).
> Approved 2026-11-20, out of a full review of `docs/spec/*`, `hardware/*` and `docs/grow/*`.
> The spec changes in §9 have been applied to `docs/spec`, `docs/grow`, `hardware`, the backlog and the README. The specs are the source of truth; this doc records the decisions and why.

## 1. Intent

Rhizel was planned nodes-first: the MQTT pipeline (M2) came before any plant or care features (M5). But the plants exist **today**: soil houseplants, plants in water, and soon seed batches and a first DWC grow. The nodes are months away (M1/M3 bench work).

So the **first software is the app itself**: a self-hosted, mobile-first plant manager that tracks every plant in the home, tells the owner what to do today, and records everything (telemetry is a feature, not an afterthought). Nodes and addons are then plugged into a working app one by one, which also exposes inconsistencies in the spec early.

**Hydroponics stays the main focus.** Soil and water plants are a bonus that fits the same model without breaking anything.

Reference point: **Planta** (plants as first-class records, rooms, care reminders), but self-hosted, telemetry-heavy, and ready for sensors.

## 2. Goals, non-goals, anti-goals

### Goals (v1)
- One place for **every plant**: hydro (DWC bucket, Eurobox, Kratky, hydroculture), soil pots, plants living in water, and propagation.
- **Plants as first-class records** with a full history: origin, stages, placements, photos, journal, health (pests, diseases), harvests and harvest stats.
- **Propagation tab**: temporary vessels and **seed batches** with germination telemetry.
- **Care tasks**: rules → tasks → a **Today** view and a daily digest, for every system and plant, with no node required.
- **Manual readings and maintenance log**: pH/EC from the pen or drop test, litres added, reservoir changes, HOCl doses, watering, fertilizing.
- **Rooms** in the model (a Home Assistant area mapping becomes possible far in the future).
- Usable from the phone while standing next to the plant: **installable PWA**, camera upload, one-tap task completion.
- Built on the planned stack and repo layout, so the node pipeline (M2+) drops in without rework.

### Non-goals (v1, all planned later)
- MQTT ingest, nodes, sensor alerts, the safety page, the 3D scene, automation/addons, the Home Assistant bridge, timelapse.
- Online species databases (Perenual, Trefle, …).
- Multi-user accounts (far future; see §8).
- Public exposure (Cloudflare Tunnel/Access is a later infra option, not v1).

### Anti-goals (would make v1 a failure even if it works)
- **Logging is slower than a notebook.** Recording a reading, a watering or a photo must take a few taps from the phone.
- **A dead end for nodes.** Anything that would need a rewrite when sensor data arrives (e.g. per-device targets, a non-Postgres DB, a framework that can't host a long-running MQTT client).
- **Owner-specific values hard-coded** (city, currency, shop names, timezone). The repo may go open source one day.
- **Automatic watering of anything** without meeting `06-water-safety.md`. A pump watering a pot is a water mover.

## 3. Constraints

- Single user. Self-hosted in Docker on a small amd64 host (resource budget from 04 §1).
- Remote access: over a VPN (e.g. Tailscale), which also resolves the LAN's internal hostnames.
- **HTTPS comes from a reverse proxy:** the app runs behind a TLS-terminating reverse proxy on an internal HTTPS hostname with a valid certificate, resolved on the LAN and over the VPN. A public hostname may follow later. The app itself serves plain HTTP inside Docker, takes its **public base URL from config** (used for deep links, Gotify/Discord click URLs and web-push subscriptions), and must work correctly behind a TLS-terminating proxy (trusted proxy, secure cookies, WebSocket upgrade). No hostnames go in the repo.
- Stack fixed by D3/D6: TypeScript end to end, Fastify, Drizzle, Postgres with TimescaleDB, React + Vite.
- Notifications: **no ntfy**; web push is built in, every other service goes through Apprise. See §6.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | Monorepo per 05 layout: Fastify backend + React/Vite PWA + shared Zod schema package, Docker Compose | More wiring up front; matches D3/D6 and the repo layout, and the MQTT ingest becomes one more backend module | **Chosen** by the owner |
| B | Full-stack framework (Next.js / TanStack Start) | Faster CRUD screens, but the always-on MQTT client + WebSocket fan-out fit badly, so it would be split out later anyway | Rejected |
| C | SQLite for v1, Postgres later | Saves almost nothing; the migration lands exactly when sensor data starts | Rejected |

Species data: **built-in list + per-plant edits** (chosen). An online database import or a shared community database is a later option, especially if the repo goes public.

## 5. Domain model

Extends `07-system-model.md` and `04-server.md §3`. Field names follow `04-server.md` §3, which is canonical; the builder may adjust the rest.

```
Location (room) ──► Rack ──► System ──► Reservoir (water-holding types only)
      │                         │
      │                         └──► Site (one plant position: a net pot, a soil pot)
      │
      ├──► free-standing System (a soil pot on a windowsill, a hydroculture houseplant)
      └──► Propagation vessel (tray, jar, glass)  ──► Seed batch

Plant ── placed in (over time) ──► Site | Propagation vessel
```

### 5.1 Location
- `location(id, name, sort, notes)` — a room. Racks and free-standing systems belong to a location. A rack keeps `location_id`.

### 5.2 Systems
- `system.location_id` is required; `system.rack_id` is optional. When `rack_id` is set, `system.location_id` equals the rack's location. Moving a rack to another room moves its systems in the same transaction, and every system change validates the pair.
- **Container and layout live on the `system`** (sites hang off the system). For a single-container system the `reservoir.volume_l` follows `container.volume_l` on every container change, in the same transaction, and a container change is re-checked against the layout. Multi-container systems (RDWC) are revisited at M7.
- New system types next to `dwc`, `rdwc`, `nft`, `tower`, `kratky`, `hydroculture`. (`rdwc`, `nft` and `tower` stay in the type list but are **not creatable in v1**; they are level `active`, are enabled at M7, and then need a T2 containment + 06 §8 max-release worksheet checklist item before `active`.)
  - `soil_pot` — one pot, one plant, medium = soil mix (recorded: pot size, soil mix, drainage).
  - `water_culture` — a plant living long-term in water (not propagation).
- `reservoir` exists only for water-holding types. `site.system_id` is always set; `site.reservoir_id` is nullable (null for `soil_pot`).
- **Status without a node:** a system goes `active` without any node. Status follows the **water-risk level** (06 §2: `none` / `static` / `active`, computed from the type, the container's `volume_l` and bound addons; it can be raised by hand, never below the computed level; clearing the override returns to it). Level `none` goes `active` on create. Level `static` (`dwc`, `kratky` in v1, or any water-holding container over 3 L of **free water**; a `soil_pot` is always `none` unless raised by hand) stays `commissioning` until the WS-VER-01 48 h leak test is ticked (no electronics needed). A system at level `active` (M7) also needs the `t2_worksheet` item; v1 can't create or override to it. Propagation vessels skip it. Attaching a node later only adds bindings; the one exception is adopting a water-moving addon, which raises the level to `active` and returns the system to `commissioning` until its T2 items are done. In v1 the hand override accepts only `static` or `null`, and every override or status change is logged (`system_log`, 04 §3). Each device or binding gets its own sensor-trigger checklist (WS-VER-01b) before it counts for alerts or interlocks. This replaces the "can't go active until required bindings" rule in 07 §2.

### 5.3 Plants
- `plant(id, name, species_id, cultivar, origin, origin_batch_id?, parent_plant_id?, acquired_at, status, ended_at?, end_reason?, care_overrides jsonb)`
  - `origin` ∈ `seed | cutting | division | bought`. `parent_plant_id` links a cutting or division to its mother plant (e.g. houseplant propagation).
  - `status` ∈ `alive | dead | given_away | composted | lost`. Ending a plant keeps all its history.
- `placement(plant_id, target_type: site|vessel, target_id, valid_from, valid_to?)` — a vessel, or the site of a single-container system (`layout: single`), can hold **several plants** (e.g. three cuttings in one vase, two plants in a hydroculture pot); a site in a grid (one net pot in a lid, tower or channel) holds **one** plant, enforced (changed 2026-11-22 after the owner's first click-through). Seedlings sharing a cube before thinning are still a seed batch, not plants. Exactly one open placement per alive plant (or none = "unplaced", allowed for a just-bought plant). The normal path is vessel → site once. Site → site moves are possible ("Move plant" action) but rare.
- `plant_stage(plant_id, stage, time)` — stage history. Starting stage defaults from origin (seed → `germinating`, cutting → `rooting`, bought → chosen in the form); if the species doesn't have that stage, the species' first stage is used. Allowed stages come from the species.
- **Harvest moves from site to plant:** `harvest(id, plant_id, time, count?, weight_g?, quality?, note)`. Stats per plant: total, count, best, worst, average, per-week chart.
- `health_issue(id, plant_id, kind: pest|disease|deficiency|damage|other, name, severity, started_at, resolved_at?, note)` + `treatment(id, health_issue_id, time, what, note)`. A quick `health_score` (1–5) can be logged on its own and charted.
- `journal_entry(id, plant_id, time, text)`; photos can attach to it.
- Reservoir-level things (pH, EC, root rot) stay on the reservoir; plant timelines show the reservoir's events alongside their own (07 §1a "disease is shared").

### 5.4 Propagation
- `vessel(id, location_id, name, kind: cube_tray|jar|glass|pot|other, medium: rockwool|leca|perlite|water|soil|other, status: active|archived)`.
- **Seed batch** `seed_batch(id, vessel_id, species_id, cultivar, seed_source, sown_at, sown_count, pretreatment jsonb, status: active|done)` — pretreatment e.g. `{stratified_days: 21, soaked_h: 10}`.
  - `batch_count(batch_id, time, sprouted, alive)` — a time series, so germination curves and days-to-sprout survive.
  - **Graduate:** pick N seedlings → each becomes a plant (`origin=seed`, `origin_batch_id`) placed into a site, a soil pot, or a vessel; the rest are recorded as `given_away` or `composted` counts on the batch. Germination rate and survival stay queryable.
- Cuttings go straight in as plants (`origin=cutting`) placed in a vessel; there is no batch for them.
- When the last plant leaves a vessel, the UI asks "archive this vessel?".
- Vessels can have care rules (change the water every 5 days, mist the cubes).

### 5.5 Species & care profiles
- Species ids are slugs (`a-z`, `0-9`, `-`); user species derive theirs from the common name, and `new` is reserved (it is the new plant kind page).
- Species are **data files in the repo** (one YAML/JSON per species), loaded at startup and synced into a `species` table. User-created species and edits live in the DB (`source: builtin|user`); builtin updates never overwrite user edits.
- A species has: names (common, latin), `kind: hydro|soil|both`, allowed stages, and per-stage profile values. **Stages use one shared vocabulary:** `germinating, rooting, seedling, vegetative, flowering, fruiting, growing, dormant`. Each species declares an ordered subset of it, and the loader rejects any other name. Per-stage profile values:
  - hydro: pH range, EC range, water °C range (as in 04 §4's table);
  - soil/water: watering interval, light need, fertilizer interval, humidity, notes.
- Builtin species are **species-level** (cultivars are set per plant, 07 §1a), so the repo isn't tied to one grower's crops. Initial set: tomato (*Solanum lycopersicum*), pepper (*Capsicum annuum*), hot pepper (*Capsicum chinense*), alpine strawberry (*Fragaria vesca*), Monstera deliciosa, seedling/clone generic. The owner adds more in the UI.
- A plant's effective profile = species stage profile + its `care_overrides`. Reservoir targets = intersection of its plants' effective profiles (unchanged from 07 §1a).

### 5.6 Readings, maintenance, photos
- `manual_reading` and `maintenance` from 04 §3, with scope extended to `system | reservoir | site | plant | vessel`. New maintenance kinds: `water` (soil), `fertilize`, `repot`, `rotate`, `wipe_leaves`, `prune`, `treat`.
- `photo(id, owner_type: plant|system|vessel|batch|journal|health_issue, owner_id, taken_at, file, thumb, caption)`. Stored on a Docker volume; metadata in Postgres. Shown on the relevant timeline.

### 5.7 Care rules & tasks
- As in 04 §4a, with scope extended to `plant` and `vessel`, and new template defaults:
  - `soil_pot`: water every N days (from species, then learned from logged waterings), fertilize every N weeks in the growing season, check for pests every 2 weeks. Repot, prune, clean and wipe leaves are logged when done with **no reminder** by default ([UI design §7](2026-11-21-app-ui-design.md#7-care-status-and-reminders-ui-side-of-design-57)).
  - `water_culture`: change the water every 7 days, top up as needed.
  - propagation vessel: change the water (water/LECA), mist (cubes), check for roots.
- All triggers that work without a node (interval, stage/date, manual reading, estimate, custom) are in v1. Sensor triggers wait for nodes.
- **Amounts in task text (04 §4a): only litres in v1** (top up to NORMAL from the reservoir's known volume). v1 **logs every dose** as maintenance data: product, ml, reservoir volume, and pH/EC before and after. Suggested ml of A/B or pH-down come later, computed from that logged history once there is enough of it, so no per-product strength data has to be invented now.

## 6. Notifications

Replaces D7 (ntfy). A `notify` module sends to any number of destinations, each set up in Settings › Notifications with a **Send test** button and its last result:

| Destination | Use | Notes |
|---|---|---|
| **PWA web push** (built in) | Push straight from the app, per device | VAPID. Each browser that turns it on is a device. Android shows Done/Snooze action buttons; iOS opens the app (needs the PWA installed). Needs HTTPS. |
| **Apprise services** (0 or more) | Gotify, Discord, ntfy, Telegram and 100+ more | Through the optional `apprise` container (apprise-api, stateless `/notify/`), set by `APPRISE_URL`. Each service is an Apprise link (`gotifys://host/token`, `discord://id/token`, …) with a name and an on/off switch. The deep link is appended to the text, since not every service has a click URL. No buttons. |
| **Heartbeat** | Dead-man switch (WS-ALR-04) | A general link the server calls every N minutes (1–60, default 5) with a timeout, retries and a wait between retries (default 10 s, 2, 30 s); healthchecks.io, Uptime Kuma push monitors and the like. An optional fail link is called once when a digest couldn't be sent anywhere. Later the rack node can ping its own check, independent of the server. |

- **Each destination chooses what it receives:** Daily digest, Alerts, or Everything (multi-select; Everything stands alone and includes kinds added later). In v1 only the digest is sent; alerts arrive with nodes.
- **At least one destination that receives Alerts must have a good send before a node with a leak sensor or a water mover can be adopted** (WS-ALR-05). The API reports it as `push_ready`; the persistent banner and the adoption gate that use it ship with nodes (M5).
- **Every notification deep-links to the task or item.** Completing a task in the app is one tap.
- Daily digest at a chosen time; quiet hours; overdue tasks escalate as in 04 §4a. Critical alerts (later, with nodes) ignore quiet hours and repeat until acked.
- **The digest:** one message a day, only when something is due (an empty day sends nothing). Title `"{n} to do today"` (`" · {m} late"` when escalated). Overdue first; more than 5 tasks are grouped by place (`"Place: Kind (N d late), Kind"`); at most 8 lines, then `"+N more"`. A digest time inside quiet hours goes out when they end, the same day. If every destination fails it retries every 15 min until midnight.
- **Escalation doesn't add messages:** a task late by `escalate_after_days` (default 3) or more makes the digest a `warning` (higher priority on the services that have one, urgency `high` for web push).

## 7. App surface (v1)

How it looks and behaves (visual system, logging sheet, Undo, care dots, each screen's layout) is in the **[UI design](2026-11-21-app-ui-design.md)**, which wins on anything visual.

Mobile-first PWA. Installable, works from the home screen, camera through a normal file input. **No offline queue in v1** (backlog): a failed save keeps everything entered on screen so the user can retry; nothing typed is lost.

| Page | Contents |
|---|---|
| **Today** | Tasks due today, overdue first; one tap to complete (with an optional quick-log form for values). Default landing page. |
| **Plants** | Grid/list of plants, filter by room, system, species, status. |
| **Plant detail** | Header (photo, species, stage, where it lives), timeline (stages, moves, photos, journal, health, harvests, care done, the reservoir's events), harvest stats, health issues, care profile + overrides, actions (log, photo, move, end). |
| **Places** | Rooms → racks → systems → sites. System detail: site map (grid/single), manual readings chart, maintenance log, care rules, leak-test checklist. |
| **Propagation** | Vessels and seed batches; sprout counts; graduate wizard. |
| **Add plant** | One short form: what (species, cultivar), origin, where now, stage. Plus **bulk add**: import a YAML/CSV list with the columns name, species, cultivar, origin, where, stage, since, notes (the build template's plant inventory), with a preview that flags unknown species and places before anything is saved. |
| **Settings** | A list of sections (a side list on wide screens): **General** (appearance, timezone — wins over the server's `TZ` env var, which is only the default), **Notifications** (digest time, quiet hours, late after; devices, Apprise services and the heartbeat as rows that open a sheet with Send test), **Species** (editor), **Export** (everything as JSON, or one CSV per table; photos stay in the backup). |

Auth: single user, password hash from env/config, session cookie. The app never trusts proxy headers for auth, so putting Cloudflare Access in front later is purely additive. Sessions are signed cookies with no server-side store (30 days): logging out clears that browser's cookie only; rotating `SESSION_SECRET` signs out every device.

## 8. Decided / left to the builder

**Decided with the owner:** approach A; rooms in the model; plants first-class; propagation tab; seed batches; soil + water plants as system types; built-in species list + edits; PWA; Tailscale first; Gotify + PWA push + Discord + healthchecks.io; app before nodes.

**My calls (owner can override):** English-only UI in v1, with every string in one place so a second UI language (i18n) can be added later; several plants per site/vessel allowed; dose logging now, dose suggestions later (§5.7); `parent_plant_id` for cuttings; health score 1–5; species as one file per species; photos on a volume; vessel auto-archive prompt; system goes active without a node after the leak test.

**Left to the builder:** API style (REST + shared Zod types is the default), state management, component library, test strategy, photo processing (thumbnails, HEIC → JPEG, EXIF stripping), migration tooling, the exact shared-package split (`packages/protocol` stays for MQTT; domain schemas can live in a new `packages/shared`).

**Kept open for the future:** accounts (design single-user cleanly; don't add `user_id` everywhere yet), i18n (keep UI strings in one place), timelapse frames attached to systems.

## 9. Spec changes to apply (from the review)

These changes were applied to the specs before any code. (The shopping lists and BOM files that some items mention have since moved out of the repo; see the [build template](../build-template.md).)

1. **06 WS-PRV-05:** exception for supervised manual work (draining by siphon into a floor canister): the owner stays present; the canister holds ≥ the reservoir volume.
2. **06 WS-BUS-02 / WS-MNT-02 / WS-BUS-05 / FW-SAFE-07:** only the **floor sentinel** cuts the light plugs (tray leaks don't). A trip from a tray in maintenance mode is **non-latching**: it stops water movers while wet and clears after the probe reads dry for ~10 s; WS-MNT-04 (wet on exit → critical) is unchanged. After any clear, lights **resume their schedule**.
3. **07 §4 / Q7:** continuous volume sensing is decided at **M8** (07 said M6).
4. **07 §2 + 04:** systems go `active` without a node (§5.2 here); add `soil_pot`, `water_culture`, Location, the plant/placement/propagation model (§5 here). Harvest moves from site to plant.
5. **02-dwc-setup, 00 §3:** rect DWC box → a 22 cm deep box with a stacked shallow box as the lid (~14 L usable for a 40 × 30 footprint, ~2.3 L/plant for 6). Air stones: 1 large per bucket, 2 small in a box (00 §3 said 2–3 per bucket).
6. **03 §1:** Mosquitto ACL: every node may **read** `rhizel/+/e/+/state`, `rhizel/+/safety`, `rhizel/+/status` and `rhizel/+/job/+`; it may **write** only `rhizel/<own id>/#`. Static ACL file, no dynamic-security plugin.
7. **01 §1 / pinout / FW-SAFE-08:** an **external button** (GPIO27) is required on every node with a safety-bus port (rack, satellite, circulator, doser, exchanger); optional on phase-1 unit nodes.
8. **Backlog and build template:** add a standalone **battery floor water alarm** to phase 1.
9. **01 §3.1, Q2:** main light = a ~200 W LED with a dimmer and ideally a 0–10 V input. Fixtures get `dimming: none | 0_10v` (later `pwm`); the server always commands `dim_pct`, the rack node translates. Verify the fixture's 0–10 V wires at M3; otherwise `lg_main` is plug-only.
10. **00 D7, 04 §1/§2/§4a:** ntfy → the channel set in §6. WS-ALR-04 dead-man → healthchecks.io.
11. **05 roadmap:** a new **MA** milestone (this doc) comes before M1; M5 shrinks to the node-related parts (adoption, bindings, sensor alerts, calibration wizard, safety page).
12. **backlog:** add ☐ **offline queue** for the PWA (log readings, tasks and photos without a connection, sync later; deferred from v1), and a 💡 Planta importer (no data to import today; nice-to-have).
13. Small fixes: 03-maintenance links 04 §5 for reminders (should be §4a); 01 §1 has the "Power" row twice; README hardware section listed a BOM file; 04 §5 says "phase 3+" (use milestones); WS-DET-04 should exempt passive types (hydroculture, soil, water culture); 01-germination cube sizes disagreed with the parts list.
