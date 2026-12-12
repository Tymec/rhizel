# Rhizel — Server & Web UI Spec

> Status: 0.5.0 (2026-12-04). Built through 0.5.0: the plant app (MA), assistants and activity (MB), versioning (MJ), backups (MI), the offline queue (MC), the seed stash (MH), nodes with simulated units (M2), wishlist, feedback, gear and costs (MF), photos through the assistant, M5a (charts, targets, alerts with notification categories, sensor tasks, live updates), and M5b (adoption wizard with per-entity bindings, live calibration wizard, status lights & quiet hours, protocol RPC), and M5c (the Safety page, rack bus monitoring, timed maintenance mode, leak alarms that repeat, the guided monthly sensor test). Rows and fields marked with a later milestone are planned. Designs: [docs/design/](../design/).

## 1. Deployment

**Host:** any small amd64 or arm64 Linux box running Docker. The image is published for both.

`deploy/docker-compose.yml`:

| Service | Image | Notes |
|---|---|---|
| `db` | timescale/timescaledb (pg16) | Volume-backed. `shared_buffers` ≈ 256 MB. |
| `server` | `ghcr.io/tymec/rhizel` (published), or built from the clone | Fastify API + MQTT ingest + MCP + serves the built web UI |
| `apprise` | caronc/apprise | Optional compose profile `apprise`: the notification gateway for Apprise services. |
| `mosquitto` | eclipse-mosquitto:2.1 | Optional compose profile `nodes` (M2). Dynamic security plugin for logins and the per-node rules, persistence on, 1883 published on the host's address on the nodes' network (`MQTT_BIND_ADDR`). (Reuse an existing broker if one exists; see Q9.) |

Setup, upgrades and backups step by step: [deploy/README.md](../../deploy/README.md).

- Resource budget: about 1.6 GB RAM with every option, < 5% CPU at idle.
- Nodes reach the broker by **IP** (DHCP reservation for the host). mDNS is unreliable across bridges.
- **HTTPS:** the server speaks plain HTTP inside Docker, behind a reverse proxy that terminates TLS on an internal hostname (resolved by the LAN DNS and over the VPN). The public base URL is config (deep links, notification click URLs, web-push subscriptions). Trusted-proxy and secure-cookie handling work behind the proxy. No hostnames in the repo. The proxy must be the only way in: the server publishes on loopback by default (`BIND_ADDR` / `HOST_PORT` in `.env` move it, e.g. to a firewalled LAN IP), or joins the proxy's Docker network with no published port.
- **Photos** live on a Docker volume; metadata in Postgres.
- Backups: the in-app daily backup (MI: data + photos, newest 14 kept, restorable by a newer Rhizel), plus an optional `deploy/backup.sh` dump (`pg_dump` + a tar of the photo volume) and a host-level snapshot. Dump restores go through TimescaleDB's `timescaledb_pre_restore()` / `timescaledb_post_restore()` (see `deploy/README.md`).
- Shutdown or upgrade of the server has **no safety impact** (R1). Only history and automation pause.

## 2. Backend

Node 22 LTS, TypeScript, Fastify, MQTT.js, Drizzle on Postgres/Timescale. Domain Zod schemas (API inputs, system/layout/species rules) live in `packages/shared` and are used by both server and web; MQTT schemas live in `packages/protocol` (M2). Single user, password from env, session cookie, reached over the LAN or a VPN (e.g. Tailscale) behind the reverse proxy. The app never trusts proxy headers for auth, so adding Cloudflare Access later is purely additive.

| Module (`server/src/`) | Status | Responsibility |
|---|---|---|
| `ingest` | built, M2 | Subscribes `rhizel/#` as `rhizel-server` (persistent session, QoS 1, LWT on `rhizel/server/status`); validates every message with `@rhizel/protocol` (invalid → the node's bad-message count and last error, logged at most once a minute, never a crash); per-node ordering; batched sample writes (1 s or 500 rows, bounded, re-sent readings kept once); node liveness (battery nodes by their wake schedule); 5-minute and hourly rollups every 5 minutes. Values reach open apps through `GET /api/events` (`rules`); pages refetch every 5 s only while that stream is down. |
| `nodes` | built, M2 + M5b | Nodes, entities (gone ones kept), meta history, **broker logins** through Mosquitto's dynamic security plugin (one shared `rhizel-node` role with `%u` rules; a reconcile at start and hourly), pairing, **adoption wizard** (per-entity bindings to system/reservoir/rack, WS-ALR-05 push-ready gate for risky entities, optional WS-VER-01b sensor-trigger verification), live **calibration wizard** (pH, EC, pot moisture) with calibration history & pen-check mismatch hints, **status lights & quiet hours** (`LightSync`: live `set_attention` on mains nodes, `attention_ack` on battery nodes, `identify`, `test_light`), and **RPC** (`nodes/rpc.ts`: `cmd` ↔ `cmd/result` by `req`, 30 s timeout). Removing a node revokes its login and keeps its history. Retiring a node clears its retained `job/+` messages (M9+). Builds `config/desired`: name, `tz` as POSIX from the Settings timezone, battery wake / chemistry `chem_s` intervals, `tds_factor`, `quiet_hours`, `status_light`, and `attention_ack`; `rev` = Unix seconds of the change; tracks the reported rev and any rejection. `rack_peers` (the rack's other bus nodes) is built (M5c); `interlock_peers` (from bindings) joins at M3. [Design](../design/2026-12-02-m5b-nodes-design.md) |
| `sim` | built, M2 | Developer mode. Simulated unit and pot nodes run inside the server with their own broker logins and publish like the firmware; logged care nudges them; the fault script (`pnpm sim`) drives them through `/api/dev/` with a `dev`-scope key. They attach only to test systems; their data stays out of exports, backups and the digest. |
| `places` | built, MA | Rooms, racks, areas (a shelf, a windowsill: `/api/areas`, and `POST /api/areas/move` to put several systems and vessels in one area, or none, all or nothing), systems (from templates), reservoirs and sites; layouts, occupancy and water risk (07 §1). Deleting an area leaves what it held in the room and turns equipment picks of the area into picks of what it held; deleting a room takes its empty areas. |
| `plants` | built, MA | Plants, placements, stage history, journal, health issues + treatments, health score, harvests + stats (07 §1b) `POST /api/plants` takes an optional `new_home` (`soil_pot` or `water_culture`, with a room by id or a room name) instead of a `target`: the server makes a pot or jar named after the plant ("Basil pot", "Basil jar"), reuses a room of that name or makes it, and makes the care rules after the plant is in; sending both `new_home` and a `target` is a 400. |
| `propagation` | built, MA | Propagation vessels, seed batches, sprout counts, graduating seedlings into plants (07 §1b); seed packets (MH) |
| `species` | built, MA | Built-in species files + user species and edits, per-stage care profiles (D20), `seed_life_years`, and `harvest` (optional; `false` = not grown for food, which hides the plant page's Harvest button; absent = true, so no migration, the document is jsonb) |
| `photos` | built, MA | Upload, thumbnails, attach to plants, systems, vessels, batches, journal entries, health issues, seed packets and purchases. The app uploads to `POST /api/photos`; an assistant's `add_photo` link uploads to `POST /mcp/photos/:token`; both store through `photos/service.ts` (`storePhoto`). `GET /api/gallery` lists photos newest first with one filter (a kind, or one plant, batch, system or vessel; a plant's notes' and health issues' photos count for it; receipts and packet photos stay out), cursor paging, a total and whole-month counts, and `GET /api/gallery/owners` lists the things that have photos; a photo moved back by undo graduation keeps the plant's name (`moved_from`) |
| `care` | built, MA | Care rules → tasks with due dates for systems, plants and propagation vessels, including **anything with no node** (§4a); the care log (every dose: product, ml, volume, pH/EC before and after), manual readings, "days since"; care modifiers (settling in, resting, display plants). Feeds the daily digest. |
| `notify` | built, MA | Destinations: **PWA web push** per device (built in) and any number of **Apprise services** (Gotify, Discord, ntfy, … through the optional apprise-api container), each choosing its categories (Digest, Urgent, Warnings, Node health, Sensor tasks, or everything; §4) and each with a test per category. At least one destination receiving Urgent must have a good send before a node with a leak sensor or water mover can be adopted (WS-ALR-05, `push_ready`). Deep links into the app, once-a-day dedup, quiet hours, daily digest, critical re-notify (WS-ALR-01). Calls a **heartbeat** link every N minutes as the dead-man switch (WS-ALR-04). |
| `auth` | built, MA | The one password (argon2 hash from env), the session cookie and the login rate limit (§8). |
| `settings` | built, MA | Timezone, digest time, quiet hours, currency, the Light measure (`light_display`, display only) and the other app settings. `extras` holds four switches (`costs`, `supplies`, `nodes`, `assistants`), off on a new install; hiding one never deletes data, and extras only declutter the app's screens: assistant (MCP) tools stay available whatever they are set to. `nodes` and `assistants` read as on while a sensor node or a working assistant key exists, and turning them off then is refused (409). A migration turns on the extras an existing install already uses, so nothing disappears on upgrade. |
| `welcome` | built | `GET /api/welcome` says whether the new-install guide shows and which of its three steps (a plant, a care log, reminders) are done; it closes by itself once all three are, or with `POST /api/welcome/hide`; `POST /api/welcome/show` brings a hidden one back (Settings › About, while it is hidden and not finished). Installs that existed before it are marked done by the migration. App only, not in MCP. |
| `export` | built, MA | CSV/JSON export of the grower's data; secrets and simulated data left out. Every CSV text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheets show it as text, not a formula; numbers are written as they are. |
| `keys` | built, MB | Assistant keys (MB-2): made, listed and revoked in Settings › Assistants (off on a new install: Settings › Extras) with a session only; `rz_` + 32 random bytes, stored as SHA-256 with an 8-character prefix to tell them apart, scopes `mcp`, `dev` (the simulator's `/api/dev/`), later `api` and `plugin`, last use noted at most once a minute. Never exported. |
| `mcp` | built, MB | The MCP endpoint at `/mcp` (Streamable HTTP, outside `/api/`): an assistant key in `Authorization: Bearer`, a foreign `Origin` refused, in-memory sessions bound to their key (revoking ends them at once). Read and write tools that take ids only and call the same services as the app (`server/src/mcp/tools/`); the grow guides, water safety, build template and glossary as resources (copied into the image under `DOCS_DIR`) and three guided prompts. Deletes (`delete_area` among them), retiring and ending plants are confirmed by the grower in an elicitation form (refused without one); `record_leak_test` only on the grower's own confirmation (MB design §6.6). Safety is read-only for assistants: `get_safety_status` and `list_safety_tests`; acknowledging, silencing, maintenance mode and the monthly test stay app-only. `add_photo` attaches a file from the grower's computer to a plant, seed batch or system: it hands out a one-time upload link (`POST /mcp/photos/:token`, 10 min, one photo, bound to the key) and a curl command, so the image never passes through the model; it needs a client that can run a shell where the file is. It's stored like an app upload, without EXIF or GPS (the taken-at date is kept) ([design](../design/2026-11-29-assistant-photos-design.md)). `get_batch` and `list_photos` read batches and photos (no URLs). `log_env_reading` logs hand light (lux) and heater probe readings; `get_series` reads them back and `delete_reading` deletes them. Never: changing or deleting photos, settings, notifications, keys, anything that moves water. **Standing rule:** every feature that lets the grower create, change or act on data in the app ships with the matching MCP tools in the same milestone; settings, notifications, keys, changing and deleting photos, and anything that moves water stay app-only. `add_plants` takes `new_home` like the plants route. |
| `activity` | built, MB | Who changed what and why: an actor context per request (session = you, a key = an assistant, an `add_photo` upload link = its key's assistant) overridden for nested automations (the reading check) and background work, `record()` in every write, `GET /api/activity`, "via …" on timelines. A coverage test calls every write route. |
| `about` | built, MJ | The version and commit (`/api/version`), the bundled changelog and the opt-in release check. |
| `backup` | built, MI | One `.tar.gz` (manifest, data as JSON, photos) for downloads (`GET /api/backup`), the daily backup into `BACKUP_DIR` (time and keep N in Settings, last result, a failure alert) and restore (`POST /api/restore/preview`, `POST /api/restore`) into an empty instance only, all in one transaction; an older backup goes in at its own migration and the real migrations bring it forward. Secrets are never in a backup. Other writes answer 503 while a restore runs. |
| `offline` | built, MC | An `Idempotency-Key` header on the queued writes (care, readings, task done/snooze/skip, journal, photos) stores the key with its answer in the write's transaction, so a resend gets the first answer; keys kept 30 days. Task actions may carry `seen_at` and are refused (409, who and when) when the task was done since. Queued writes keep their `at`, capped to now. |
| `wishes` | built, wishlist | Plants and seeds the grower wants: species or free text, cultivar, seeds/plant/cutting, where from, a "from" month; "got it" links a wish to the seed packet or plant it became, and "put back" undoes that ([design](../design/2026-11-26-wishlist-design.md)) |
| `feedback` | built, feedback | Screenshots with marks, a category, a note and the page context; saving needs developer mode, reading and closing don't; PNG checked and capped, files under the photo folder's `feedback/`, in backups but not galleries; MCP list/get (with the image)/mark fixed ([design](../design/2026-11-26-feedback-design.md)) |
| `gear` | built, Gear | Equipment per room (lights, pumps, air pumps, fans, heaters; watts, hours per day; and optional state: a light's dim level and on/off times, a fan's speed, a heater's thermostat set point, watts measured at a plug; `watts` means full power once a level is set, so a first level on equipment that has watts is refused unless the same request sends `watts`; with both times set, hours per day follow them) and its scope: the whole room, or any mix of areas (it follows what moves in and out) and picked systems, vessels and plants; lights mark what sits beside them rather than under. `GET /api/affects` lists the active equipment reaching a plant, batch, system or vessel now (via the plant, its home, its area or the room). `GET /api/equipment/:id` is the equipment page: the view, this month's electricity and its readings. Moving equipment to another room turns its area picks into what they held, then drops what isn't in the new room; unplacing a plant keeps its picks, moving it to another room (on its own or with its system, vessel or rack) drops them. The product shelf (role, container size, dose per litre and per stage, a container row per opened bottle, rough % left) and "what you used": product uses on care logs, treatments, new systems and sowing, written in the same transaction as the log, plus the dose calculator behind the prefill. |
| `env` | built, MZ | Hand readings of light and heater probe temperature: `POST/GET /api/env-readings` and `DELETE /api/env-readings/:id` (lux on an area, system, vessel, plant or a tray's batch; `probe_c` on equipment; back-dating allowed, the future not; a lux reading stores the state of the lights reaching it), and `GET /api/light` (a plant's newest reading that reaches it against its species range for its stage: verdict, DLI when a lamp with hours reaches it; other things answer with their latest lux). Records only: nothing here feeds an interlock, cap, alert or task. `latestEnv` and `envSeries` are the read side; bound sensor samples (MQ) join there later. |
| `costs` | built, MF | Purchases with lines, splits and receipts; prices into seed packets, shelf containers, equipment and bought plants; energy by fixed estimate (the watts the estimate uses are the measured watts, or watts scaled by the level, snapshotted in each period as `used_watts`) with kWh price history (metered plugs: a hook only); harvest value from a market price per kg or piece with history; costs derived on read for the Costs page, the money cards and the MCP tools, never stored as totals; the currency setting ([design](../design/2026-11-26-costs-design.md)) |
| `rules` | built, M5a | Targets per system (§4), the sensor check: node values against them through "out for" clocks, node health (offline, battery, quiet sensors, the broker), alerts opened, raised, lowered and closed; feeds sensor tasks (§4a). Fed by an in-process event bus as values are stored, swept every minute. `GET /api/events` streams values, alerts, tasks and node changes to open apps (server-sent events in `events/`, heartbeat 25 s, values at most once a second per sensor). Routes: `GET|PUT /api/systems/:id/targets`, `GET /api/systems/:id/series`, `GET /api/nodes/:id/entities/:entity/series`, `GET /api/alerts`, `POST /api/alerts/:id/ack`. [Design](../design/2026-11-28-m5a-sensors-design.md) |
| `automation` | planned, M9 | **Addon orchestration** (§5). Disabled entirely until an addon is adopted. |
| `jobs` | planned, M9 | Job queue per water mover. Tracks node `job/<mover>` messages. Raises a `warning` for any retained `running` job from a node that has been offline for more than 5 min. Enforces one job per reservoir at a time and quiet hours (WS-NOI-04). |
| `nodes/rpc` | built, M5b | `cmd` ↔ `cmd/result` by `req`, 30 s timeout (lives inside `nodes`) |
| `safety-view` | built, M5c | Aggregates each node's `safety` topic (`node.safety`, `safety_at`) into the rack-wide view behind the Safety page (`GET /api/safety`). Opens `leak`, `floor_leak`, `bus_tripped`, `safe_hold`, `probe_fault`, `maintenance_expiring` and `sensor_test_due` per node, `rack_node_silent` from node health, and `bus_disagreement` per rack after a 10 s grace (WS-BUS-03). Attributes a bus trip to a tray in maintenance mode from the rack node's `safety.maintenance` array, so that trip is a `warning` and member `BUS_LOST` is suppressed (WS-ALR-01). Commands go to the node over RPC: `POST /api/safety/nodes/:id/ack` (latch), `/silence` (buzzer, 15 min), `/maintenance` (start, extend, end; at most 4 h, logged as care) and `/test-mode` (one probe at a time for the monthly test). `GET|POST /api/safety/tests` list and record monthly test results (`safety_test`, WS-VER-02). The `check_trays` care rule pauses while a verified leak probe covers the system (WS-DET-09). The dead-man check (WS-ALR-04) is the heartbeat in `notify`. [Design](../design/2026-12-02-m5c-safety-design.md) `summary.in_use` (any node or water system exists) and `summary.water_nodes` (a node moves water) tell the app whether to show Safety. |

## 3. Data model

**Built tables:** [`server/src/db/schema.ts`](../../server/src/db/schema.ts) is the source of truth (migrations in `server/drizzle/`). In groups:

- **Places:** `location` (a room), `rack`, `area` (one room's named spot; kind `shelf`, `table`, `windowsill`, `floor`, `other`), `system` (container + layout live here; water-risk override; `is_test`; `area_id`), `reservoir`, `site`, `system_log`, `commissioning`. `system.area_id` and `vessel.area_id` reference `area (id, location_id)` together with their own room, so an area can never hold something from another room.
- **Plants:** `plant` (incl. `tracking` full|display and the `divided` end), `placement` (`site_id` or `vessel_id`), `plant_stage`, `plant_recovery`, `journal_entry`, `health_issue`, `treatment`, `health_score`, `harvest`, `photo`.
- **Propagation:** `vessel`, `seed_packet`, `seed_batch`, `batch_count`, `species`.
- **Care:** `care_rule` (`every_days`, `learn`, `anchor_at`, snooze), `task` (due date; from a rule, a reading or a one-off; `closed_by` grower|reading|sensor), `maintenance` (the care log; scopes system|vessel|plant), `manual_reading`.
- **Sensors (M5a):** `target` (per system and metric: `min`, `max`, `crit_min`, `crit_max`), `alert` (scope system|reservoir|node|rack, kind, metric, severity warning|critical, opened/closed/acked, value and limit, `test`, `notified_at`, `held_at`, `urgent_sent`; one open per scope, kind and metric).
- **Nodes (M2 + M5b + M5c):** `node` (incl. `rack_id`, `chem_s`, `tds_factor`, `light_config`, and the last `safety` payload with `safety_at`), `entity`, `binding` (incl. `verified_at`), `node_config`, `node_event`, `calibration`, and the Timescale hypertables `sample` (30 days, compressed after 7), `sample_5m` (a year) and `sample_1h` (forever). `commissioning.node_id` (`text`, FK to `node.id`) records WS-VER-01b `sensor_checklist` items. `safety_test` (node, entity, time, result passed|failed, note; indexed by node, entity and time) holds the monthly probe tests (WS-VER-02).
- **Gear and costs:** `equipment` (`whole_room`; optional `level`, `level_max`, `on_at`, `off_at`, `setpoint_c`, `measured_watts`, `measured_level`), `equipment_serves` (its stored scope: systems, vessels, plants and areas), `light_beside` (things a light reaches that sit beside it), `equipment_period` (its serves are the expanded reach, never an area: a new period starts when the reach, the hours or the watts the estimate uses change, past ones are never edited; period energy = `used_watts ?? watts`), `env_reading` (hand readings: `target_type` area, system, vessel, plant or equipment, `metric` lux or probe_c, `data.lights` the reaching lights' state when read; no foreign key on the target, deleting the target deletes them), `product`, `product_container`, `product_use`, `purchase`, `purchase_line`, `purchase_share`, `energy_price`, `market_price`.
- **App:** `setting`, `push_device`, `notify_target`, `notify_log`, `access_key`, `activity` (add-only), `idempotency_key`, `wish`, `feedback`.

**Planned** (sketch, with the milestone that adds it):

```
containment(id, rack_id, tier: t1|t2, capacity_l, serves jsonb)          -- M3/M7
light_group(id, rack_id, name, plug_entity, dim_entity?, schedule jsonb)  -- M3
tank(id, rack_id, kind: clean|dirty|dose_bottle, liquid?, capacity_l)     -- M10
job(id, node_id, type, target_id, args jsonb, state, run_level, created_by: user|automation, reason?, started_at, ended_at)   -- M9
```

Planned columns: `equipment` gets `alarm`, `light_group_id`, `plug_entity`, `mount`, `scene_pos` (M3); `reservoir.volume_curve` (M8); `node.scene_pos` and `scene_rot` (M6); `site.pos` and `system.template_version` (M6).

**Water risk** (06 §2): effective level = computed level (type + container volume_l as free-water volume + bound addons; `soil_pot` is always `none`), raised by water_risk_override if that is stricter. The hand override can't go below the computed level; clearing it returns to the computed level (allowed, logged as `override_changed`). A container change can lower the computed level. A system at effective level `active` reaches status `active` only with both a `leak_test` and a `t2_worksheet` item; any rise to `active` returns it to `commissioning` (06 §2, WS-VER-01).

**Targets attach to systems, not nodes**, so swapping a node keeps them. A row exists only where the grower set something; otherwise a metric's range is the intersection of the plants' effective care profiles (species stage profile + plant overrides); for air °C and humidity that range is only the chart band, and only the grower's own limits raise alerts. Water metrics (pH, EC, water °C) belong to the reservoir: a reservoir several systems share has one set, edited on the reservoir's own system, checked once (one alert, one task). Readings are shown per system by resolving the bindings at that point in time. Retention: raw samples 30 days, 5-min aggregates 1 year, hourly forever.

## 4. Targets & alerting

- **As built (M5a):** per metric `min`/`max` and optional `crit_min`/`crit_max`. A value has to stay out 10 min (humidity 30 min) before anything opens; it counts as back only 5 % of the range's width inside the limit. Water °C without the grower's values: warning outside 15–24 °C, urgent above 26 °C (the plants' `water_c` range is the chart band only). Air °C and humidity alert only on the grower's own limits; the plants' range is the chart band. With one limit only, the margin is 5 % of that limit's value. Values with a quality other than `ok` never open, raise or close anything.
- **Which condition opens what** (one thing each): pH/EC off target → an adjust task (§4a); outside a critical band the grower set → `out_of_range` critical. Water, air °C, humidity off → `out_of_range` warning, raised in place to critical. `level_critical` false (water below the mark) → critical alert at once; `level_low` false for 10 min → a top-up task. `node_offline` (mains 5 min, battery 2 × `report_s` + 5 min), `battery_low` (≤ 20 %, clears ≥ 25 %), `stale_entity` (a bound numeric sensor silent 3 × its node's report interval, 3 min on mains — scaled to `max(3 min, 3 × chem_s)` for pH/EC/TDS — while its node is online), `broker_down` (5 min; one alert, and no per-node ones meanwhile). **M5b probe & config alerts:** `uncalibrated` (bound entity publishes `q = "uncalibrated"`), `calibration_due` (bound `ph` > 21 days without calibration), `probe_slope_low` (latest `ph` slope < 85 %), `pen_mismatch` (hand pH/EC reading disagrees with fresh `q = "ok"` node reading), and `config_out_of_sync` (`config_rejected`, mains > 2 min out of sync, or battery node woke past `desired_at` without matching `reported_rev`). After a server start or a broker reconnect, node checks wait 5 min (`battery_low` excepted: it goes by stored values). One offline rule (`nodes/offline.ts`) drives the alert and a sleeping node's status, so a node with `node_offline` open never still watches the level (an LWT `offline` stops the watch at once). "Got it" acknowledges; an alert closes only when its condition does. Test systems and simulated nodes mark their alerts `test`.
- **Notification categories** (per phone and Apprise service, `*` = everything, new ones too): Digest, Urgent (critical alerts; ignores quiet hours, repeats every 30 min until acknowledged; "back to 24.8 °C" when it clears; leak-class alerts repeat every 5 min, WS-ALR-01), Warnings (also a failed backup) and Node health (held by quiet hours, sent once after if still open), Sensor tasks (off by default). A closed warning sends nothing. Test systems send nothing unless Settings › Developer › Notify for test systems is on. Destinations that had `alert` got Urgent, Warnings and Node health.
- **Safety alerts (M5c):** `leak`, `floor_leak`, `bus_tripped`, `safe_hold`, `bus_disagreement`, `rack_node_silent` (critical) and `probe_fault`, `maintenance_expiring` (5 min before, with an extend action; WS-MNT-03), `sensor_test_due` (a probe untested for over 35 days; WS-VER-02). Leak-class alerts open at once, with no "out for" wait; a trip in maintenance mode is a warning.
- Still to come (M6+): everything from WS-ALR-*, plus `air_pump_not_running`, `flow_fault`, `suspected_leak` (WS-DET-05), `cap_reached`, `job_failed`, `tank_empty/full`.
- A node's status (built): a sleeping battery node is `asleep` until its announced wake + max(2 min, 10 %), then `late`, and `offline` by the same rule as `node_offline`.
- Severities: `warning`, `critical`. Critical alerts ignore quiet hours and re-notify until acked.

### Default species profiles (starting points — tune per plant)
The builtin library is per **species**, not per cultivar (the cultivar is set on the plant). The owner adds species in the UI. Example rows:
| Profile | pH | EC (mS/cm) | Water °C |
|---|---|---|---|
| Tomato (*S. lycopersicum*) — vegetative | 5.8–6.3 | 1.5–2.0 | 18–22 |
| Tomato — fruiting | 5.8–6.3 | 2.0–3.0 | 18–22 |
| Pepper (*C. annuum*, *C. chinense*) — vegetative | 5.8–6.3 | 1.2–1.8 | 18–23 |
| Pepper (*C. annuum*, *C. chinense*) — fruiting | 5.8–6.3 | 1.8–2.5 | 18–23 |
| Alpine strawberry (*F. vesca*) | 5.5–6.2 | 0.8–1.4 | 16–21 |
| Seedling / clone | 5.8–6.2 | 0.4–0.8 | 20–24 |

A species profile may also hold `lux` and `dli` ranges (light at the plant in lux, daily light integral in mol/m²/day), per stage or in `default`; both optional. Without `lux`, a plant's range comes from its `light` level: low 500-2,500 lx, medium 2,500-10,000, bright indirect 10,000-20,000, direct 20,000-50,000. DLI is worked out as lux ÷ 70 × the longest reaching light's hours × 0.0036. The Light setting (`light_display`: lux, dli or both) only chooses what the app shows; stored readings and what assistants see do not change.

The water °C column is the ideal range shown on charts. **Water-temperature alerts** use the realistic indoor defaults instead (warn above 24 °C and below 15 °C, critical above 26 °C, Q6), so they don't fire all the time in a heated home.

## 4a. Care tasks & reminders

Tells the user **what to do and when** for every reservoir, plant and node. It also covers **everything with no node at all**: a Kratky bucket, a houseplant in a hydroculture pot with a float indicator, soil pots, plants living in water, and propagation vessels. Alerts (§4) say "something is wrong now". Tasks say "this is due". A task is advice only. If an addon policy (§5) is enabled for the same job, the policy replaces the task.

**Concepts**
- **Care rule:** scope (system, plant or propagation vessel) + kind + trigger. The system template creates default rules (below). Every rule can be edited, disabled or added per system, vessel or plant.
- **Task:** one concrete instance with a due date: `open → done | snoozed | skipped`. Marking it **done** creates a `maintenance` entry, optionally with values (pH/EC measured, litres added, ml dosed). That entry resets interval rules and feeds the estimates. Reservoir kinds logged on a plant go to its system; so do `water` and `rotate` when the plant is alone in its system, the system has that rule and the plant has none of its own (a pot shared by several plants is not guessed at).

**Kinds** (`CARE_KINDS` in `packages/shared`): `top_up`, `reservoir_change`, `reading`, `ph_adjust` (up/down), `ec_adjust` (add nutrients / dilute), `flush`, `clean`, `calibrate`, `check` (look at the level indicator, the roots, for pests), `check_trays`, `water` (soil), `fertilize`, `rotate`, `repot`, `prune`, `wipe_leaves`, `mist`, `change_water`, `treat`, `custom`. Planned: `stage` (e.g. "lower to NORMAL", MG/M5b).

**Triggers**
| Trigger | Example | Status |
|---|---|---|
| Interval since the last matching care log (`every_days`, optionally learned) | Change every 14 d. Calibrate pH every 21 d. Water a soil pot every N days, learned from logged waterings. | built |
| Manual reading | The user logs pH 6.7 while mixing → an immediate `ph_adjust` task | built |
| Custom one-off / recurring | "Wipe the houseplant's leaves every 3 weeks" | built |
| Sensor / alert | `level_low` → top up (the timed top-up steps aside while a node watches the level). pH 6.6 > 6.3 for 10 min → "pH 6.6 · target 5.8–6.3 · about 1.2 ml pH Down for 18 L". The same task a hand reading makes; a hand reading in range closes it; after the grower closes one it waits 30 min (mixing); "calibrate the probe" when the pen and the node disagree twice in a day. | built, M5a |
| Estimate | Kratky: litres per day, learned from logged refills → "the Kratky bucket reaches MIN around Thursday" | later |
| Stage / date | 10 d after transplant: "check the roots, lower to NORMAL once they reach the water" | later |

Care modifiers (settling in, resting, display plants) change a plant's rules while they apply ([design](../design/2026-11-24-care-modifiers-design.md)).

**Nothing growing:** a system with no living plant, or a vessel with no living plant and no active batch, keeps its rules but they don't remind (paused, reason `empty`) until something grows there again. Two exceptions: `check_trays` (water safety, WS-DET-09) and custom reminders. One-off and reading tasks still show. When something goes in, every rule counts from that day (the start of the current unbroken stretch of plants or batches there; a move inside it doesn't restart it), not from the last time it was done, so nothing is late at once. A graduating seedling goes in on the day it moves out of its batch, not its sowing day.

**Generic rule (WS-DET-09):** every system with water risk other than `none` (today only `static`) gets the task **"check that every tray is dry"** every 2 d while no rack-node leak probe covers it (06 §3).

**Template defaults** (`templateRules` in `packages/shared/src/care.ts` is the source of truth; "—" = logged when done, no reminder)
| System | Default rules |
|---|---|
| `dwc` (and the M7 types) | Reading every 3 d, top up every 3 d, change every 14 d, calibrate every 21 d, clean —. With a node (built, M5a): sensor-driven refill and pH/EC tasks. Planned: while any plant in the reservoir is at `seedling`, a level check every 2 d (the fixed level sensors sit at the established-plant marks, 01 §2). |
| `kratky` | Check weekly, top up every 7 d (**only to the mark below the net pot**, never to full once the roots have an air zone), change every 35 d, clean —. |
| `hydroculture` | Check the indicator every 6 d, flush every 35 d, top up —. Planned: at MIN, a two-step task (**wait 2–3 d → refill to OPT**). |
| `soil_pot` | Water every N days (species default, then learned), fertilize every 28 d, check for pests and rotate every 14 d; repot, prune, clean and wipe leaves —. |
| `water_culture` | Change the water every 7 d, top up —. |
| With a pot node (MG) | The node's reading makes the task due instead of the interval (01 §2a): water when dry, refill 2–3 d after MIN, refill when the roots-dry float drops, top up at the top-up float. The interval stays as a fallback while the node is offline or its binding hasn't passed WS-VER-01b. |
| Propagation vessel | Cube tray: mist daily, check weekly. Jar, glass or vase: change the water every 5 d. Others: check weekly. |

Every system with water risk other than `none` also gets `check_trays` every 2 d (WS-DET-09).

**Amounts:** when the reservoir volume is known, the task text includes **litres to top up** (app v1). Every dose is logged (product, ml, volume, pH/EC before and after). **Suggested ml** of pH Down is on sensor pH tasks (built, M5a: the product's dose per litre from the shelf, else the last amount used here); A/B for the target EC comes later, computed from the logged history (same formulas as the doser).

**Notifications** (through `notify`)
- **Daily digest** at a user-chosen time: everything due today, with overdue items first. This is the "What should I do today?" list.
- Sensor-driven tasks go to the Sensor tasks category (off by default): sent once, held by quiet hours. Critical problems stay alerts (§4), never tasks.
- Every notification **deep-links** to the task, where Done is one tap (with an optional quick-log form for values). **PWA push on Android** also shows Done · Snooze 1 d buttons; Apprise services can't.
- Overdue tasks come back in the next digest. After a configurable number of days (`escalate_after_days`, default 3) they become a `warning`: in v1 that is the digest's priority (Apprise type `warning`, web push urgency `high`, the title counts the late ones), never extra messages.
- Reminders respect quiet hours. They're never critical.

**Learning:** estimate triggers use the maintenance and manual-reading history (litres added vs days between refills), smoothed with an exponential moving average so they follow the seasons. The more you log, the better the "due" dates get.

**UI:** Today (due and overdue, with upcoming; a rule task done today stays on the list marked "Done today" via `last_done`), task chips on system and plant cards, one-tap complete, and a care editor per system, vessel or plant.

## 5. Automation (addons, M9+)

Implements the "brain" side of 07 §3. It's built as **policies per reservoir**, each one independently switchable:

| Policy | Inputs | Output |
|---|---|---|
| `ph_correct` | pH (fresh, calibrated, `q=ok`), volume | `dose ph_down`, small steps, mixing wait, max N per day |
| `ec_correct` | EC25, volume, A:B ratio | `dose part_a` → wait → `dose part_b` |
| `sterilize` | schedule, volume, target ppm | `dose hocl` + maintenance entry |
| `top_up` | level / volume trend | `top_up` job, then hand off to `ec_correct` |
| `reservoir_change` | schedule (e.g. 14 days) | `change` job → `ec_correct` + `ph_correct` |

Guards (on top of the node's hard caps): no automation while any `safety` state ≠ ARMED on the rack, while the bound sensors are stale or uncalibrated, while a pen-mismatch alert is open, or during quiet hours (unless safety-related). Every automated decision is logged as an explanation, e.g. "pH 6.6 > 6.3, volume 18 L, dosing 1.2 ml pH-down (cap 5 ml/day, 2.4 used)".

## 6. Web UI

React + Vite, TanStack Query. Mobile-first, installable **PWA**. English only for now, with every UI string in one place. Pages refetch on focus and follow live updates (`GET /api/events`, M5a); while that stream is down they poll every 5 s.

**Built screens:** Today, Plants, Spaces, Propagate (vessels, batches, seeds, wishlist), Costs, Activity, Gallery (every photo by month, one filter), Search, Settings (incl. Nodes status lights, quiet hours & default TDS factor), Alerts; on the system page, charts and targets (M5a); on the node page, the adoption wizard, per-entity bindings editor, live calibration wizard, status light controls and config sync (M5b); Safety (M5c): rack-wide safety and bus state per node, latch acknowledgement and buzzer silence, maintenance mode per tray (also a quick action on the system page), the guided monthly sensor test (WS-VER-02) and its history, and emergency banners. Their layout and rules are in the [UI style guide](08-ui-style-guide.md) and the [app UI design](../design/2026-11-21-app-ui-design.md). The list below is the **planned** addon and 3D part (M6, M9):

1. **Scene (3D), the 3D plugin (M6, 05-roadmap MD):** a separate service with react-three-fiber + drei, opened from the app's Plugins section; it reads the API. Nothing about safety lives only here. A procedural rack, trays, the light frame and fixtures (overhead panels, vertical tower bars). Systems are generated from template + `hint` (bucket, rect box, tower, NFT channels, RDWC with pipes, doser with bottles, exchanger with Clean/Dirty tanks).
   - Water fill shows level or volume. Tint follows the worst alert. Badges show pH and EC.
   - The light glows when on. Pumps animate when running. A **leak flashes red on the exact tray**.
   - Click → side panel: live values, 24 h sparklines, alerts, "days since" chips, quick actions (identify, override, log maintenance, start a job).
   - Edit mode: drag onto shelves, with snapping.
2. **Dashboard (2D):** card grid per reservoir. Fallback for weak phones.
3. **Reservoir detail:** a warning when its plants' targets conflict (charts and targets are built on the system page), a **site map** (grid, tower faces or single; click a pot to see or place its plants; harvests are logged on a plant in the site; a site with no open placement shows as empty), maintenance timeline, automation policies + decision log.
4. **Node detail (addons, M9):** schedules, caps (raising one asks you to press the node's button within 60 s, WS-STP-02), run level, firmware OTA. (Entities, bindings, live calibration wizard, status light controls and config sync are built in M5b; the node's recent events carry the sensor's `entity_id`, so "Leak detected (leak tray 2)" reads the same as in the Safety log.)
5. **Jobs (M9):** queue and history. Approve or cancel (`confirm` run level).
6. **Units in Settings (ML):** display units. (The adoption wizard, status-light colours/quiet hours and default TDS factor are built in M5b; the Settings timezone wins for the digest and quiet hours, and the server's `TZ` env var is only the default until it's set.)

## 7. Non-functional

- Ingest ≥ 50 nodes × 20 entities at 1 msg/s.
- UI latency < 2 s from publish.
- Server or broker down → nodes keep every safety function. Automation and history pause. The dead-man alert comes from the **heartbeat** watcher (e.g. healthchecks.io) when the server's calls stop (WS-ALR-04).

## 8. Security

**Threat model.** One user, home network only, no internet exposure (remote access through a VPN). The network itself is **not trusted**: another service on it (a media server, a NAS app, a smart TV) can be compromised and used to reach Rhizel. The goal is that someone on the network, or even inside the server, can't flood the home or hurt the plants beyond what the hardware allows.

**1. Safety is local (00 R1).** This carries most of the weight. Everything that moves water has hard caps in the node's firmware (max run time, ml per dose and per 24 h, min interval; WS-STP-02). The network can only *lower* a cap. *Raising* one needs the node's physical button within 60 s. Interlocks and leak sensors are wired to the node or the safety bus, and there is no "force" command (WS-STP-07). A compromised server or broker can at worst dose up to the existing caps or switch lights and plug loads on and off. That is annoying, not a flood.

**2. The app.**
- One password, stored as an argon2 hash. Sessions are a signed, http-only cookie. Proxy headers are never trusted for identity.
- **Login rate limit** (built, MB-2): five failed tries per client, then a wait that doubles from 2 s up to 15 min, plus a global cap (60 failures in 5 min), so guessing the password from the network is slow. Tries still being checked count as failures, so a burst sent at once can't slip past the limit. A success clears the client's count. The client is the address the proxy itself appended (`TRUST_PROXY` trusts exactly one hop), so made-up `X-Forwarded-For` entries don't reset it. Accepted trade-off: someone guessing hard enough to hit the global cap also keeps you out until they stop.
- **Assistant keys** (built, MB-2): long and random, stored as SHA-256, scoped (`mcp`, `dev`, later `api`, `plugin`), revocable, shown once. A session cookie alone never authorises `/mcp`, and an `Origin` header other than `PUBLIC_BASE_URL`'s is refused (DNS rebinding). Revoking a key ends its open MCP sessions at once. The one credential on `/mcp` that isn't a key: an `add_photo` upload link (`/mcp/photos/:token`), a random 256-bit token held in memory, good for 10 minutes and one photo, the same `Origin` check, cut from the request log, and dropped when its key is revoked.
- **Activity log** (MB-1): every change says who made it (you, which key, which automation), so a misuse can be traced afterwards. Add-only.
- Secrets (notification links, push keys, key hashes) are never returned by the API, never exported, never written to the activity log or the server log (a failed query is logged without its values).

**3. MQTT (M2+).** One login per node (`XXXX-XXXX`, made by the app or `deploy/add-node.sh`) and one fixed rule set for every node, kept by Mosquitto's dynamic security plugin: a node writes only its own topics (03 §1). The server's admin login (`rhizel-server`, `MQTT_ADMIN_PASSWORD`) manages logins; logins live in the broker's volume, never in the app's backups (a restore onto a new broker asks for new passwords). Simulated nodes' logins are marked with the instance that made them, so two Rhizels sharing a broker never clean up each other's. The broker is reachable only from the nodes' network segment and the server, never from the main LAN; it has no TLS.

**4. The network (recommended).**
- Put nodes, smart plugs and the broker on their own IoT network (VLAN or separate Wi-Fi). The main network reaches only the app's HTTPS port. Other services sit where they can't reach the IoT segment.
- **Smart plugs:** turn on their own authentication (several models ship without it), keep their firmware updated, use the local API only, no vendor cloud.

**5. The server and its code.**
- The image is distroless and runs as a non-root user with no shell. Secrets come from the environment or the database, never from the repo.
- **Dependencies:** Dependabot (npm via pnpm, the Dockerfile and Compose base images, GitHub Actions), grouped into one weekly pull request per ecosystem, with security updates as they come. CI runs on those pull requests and runs `pnpm audit --audit-level=high` to flag known holes. Every change, Dependabot's included, lands through a pull request.
- Backups (database dump + photo volume) are kept off the server box.

**6. Out of scope for now.** Internet exposure, and with it claude.ai or phone-app connectors (they need a public HTTPS endpoint and OAuth; MB design §6.7). Multi-user accounts.
