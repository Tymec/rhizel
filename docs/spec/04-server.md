# Rhizel — Server & Web UI Spec

> Status: DRAFT v0.3 (2026-11-20). Milestone **MA (app v1)** builds the parts that need no node first: locations, plants, propagation, species, photos, care tasks, manual logs and notifications. Full design: [app v1 design](../design/2026-11-20-plant-app-v1-design.md).

## 1. Deployment

**Host:** any small amd64 Linux box running Docker. amd64-only images are fine.

`deploy/docker-compose.yml`:

| Service | Image | Notes |
|---|---|---|
| `mosquitto` | eclipse-mosquitto:2.1 | Optional compose profile `nodes` (M2). Dynamic security plugin for logins and the per-node rules, persistence on, 1883 published on the host's address on the nodes' network (`MQTT_BIND_ADDR`). (Reuse an existing broker if one exists; see Q9.) |
| `db` | timescale/timescaledb (pg16+) | Volume-backed. `shared_buffers` ≈ 256 MB. |
| `server` | built from repo | Fastify API + MQTT ingest + automation + WebSocket + serves the built web UI |

- Resource budget: ≤ 1.5 GB RAM total, < 5% CPU at idle.
- Nodes reach the broker by **IP** (DHCP reservation for the host). mDNS is unreliable across bridges.
- **HTTPS:** the server speaks plain HTTP inside Docker, behind a reverse proxy that terminates TLS on an internal hostname (resolved by the LAN DNS and over the VPN). The public base URL is config (deep links, notification click URLs, web-push subscriptions). Trusted-proxy, secure-cookie and WebSocket-upgrade handling must work behind the proxy. No hostnames in the repo. The proxy must be the only way in: the server publishes on loopback by default (`BIND_ADDR` / `HOST_PORT` in `.env` move it, e.g. to a firewalled LAN IP), or joins the proxy's Docker network with no published port.
- **Photos** live on a Docker volume; metadata in Postgres.
- Backups: a host-level snapshot (e.g. a hypervisor backup of the VM/container), plus a nightly `deploy/backup.sh` (cron): `pg_dump` in custom format and a tar of the photo volume, newest 14 of each kept. Restores go through TimescaleDB's `timescaledb_pre_restore()` / `timescaledb_post_restore()` (see `deploy/README.md`; the procedure is tested).
- Shutdown or upgrade of the server has **no safety impact** (R1). Only history and automation pause.

## 2. Backend

Node 22 LTS, TypeScript, Fastify, MQTT.js, Drizzle on Postgres/Timescale. Domain Zod schemas (API inputs, system/layout/species rules) live in `packages/shared` and are used by both server and web; MQTT schemas will live in `packages/protocol` (M2). Single user, password from env, session cookie, reached over the LAN or a VPN (e.g. Tailscale) behind the reverse proxy. The app never trusts proxy headers for auth, so adding Cloudflare Access later is purely additive.

| Module | Responsibility |
|---|---|
| `ingest` | (built, M2) Subscribes `rhizel/#` as `rhizel-server` (persistent session, QoS 1, LWT on `rhizel/server/status`); validates every message with `@rhizel/protocol` (invalid → the node's bad-message count and last error, logged at most once a minute, never a crash); per-node ordering; batched sample writes (1 s or 500 rows, bounded, re-sent readings kept once); node liveness (battery nodes by their wake schedule); 5-minute and hourly rollups every 5 minutes. Live push (WS fan-out) comes with M5's charts; until then node pages refresh every 5 s. |
| `registry` | (built, M2) Nodes, entities (gone ones kept), meta history, **broker logins** through Mosquitto's dynamic security plugin (one shared `rhizel-node` role with `%u` rules; a reconcile at start and hourly), pairing, **attach only** (known sensors bind to a system or its reservoir; nodes with a leak sensor or water mover wait for M5's setup). Removing a node revokes its login and keeps its history. Retiring a node clears its retained `job/+` messages (M9+). |
| `model` | Physical model: **locations (rooms)**, racks, systems (from templates), reservoirs, sites, tanks, **bindings** (07 §1) |
| `plants` | Plants, placements, stage history, journal, health issues + treatments, health score, harvests + stats (07 §1b) |
| `propagation` | Propagation vessels, seed batches, sprout counts, graduating seedlings into plants (07 §1b) |
| `wishes` | (built, wishlist) Plants and seeds the grower wants: species or free text, cultivar, seeds/plant/cutting, where from, a "from" month; "got it" links a wish to the seed packet or plant it became, and "put back" undoes that ([design](../design/2026-11-26-wishlist-design.md)) |
| `species` | Built-in species files + user species and edits, per-stage care profiles (D20) |
| `photos` | Upload, thumbnails, attach to plants, systems, vessels, batches, journal entries, health issues |
| `feedback` | (built, developer mode) Screenshots with marks, a category, a note and the page context; saving needs developer mode, reading and closing don't; PNG checked and capped, files under the photo folder's `feedback/`, in backups but not galleries; MCP list/get (with the image)/mark fixed ([design](../design/2026-11-26-feedback-design.md)) |
| `sim` | (M2, developer mode) Simulated unit and pot nodes run inside the server with their own broker logins and publish like the firmware; logged care nudges them; the fault script (`pnpm sim`) drives them through `/api/dev/` with a `dev`-scope key. They attach only to test systems; their data stays out of exports, backups and the digest. |
| `config` | (M2: name, `tz` as POSIX and battery wake intervals; `rev` = Unix seconds of the change) Builds `config/desired` (including `interlock_peers` derived from bindings, `rack_peers` from the rack assignment, and `tz` from the Settings timezone), tracks the reported rev |
| `rules` | Targets, staleness, built-in alerts. Opens and closes alerts. |
| `notify` | Destinations: **PWA web push** per device (built in) and any number of **Apprise services** (Gotify, Discord, ntfy, … through the optional apprise-api container), each choosing what it receives (digest, alerts or everything) and each with a **Send test**. At least one destination receiving alerts must have a good send before a node with a leak sensor or water mover can be adopted (WS-ALR-05, `push_ready`). Deep links into the app, once-a-day dedup, quiet hours, daily digest, critical re-notify (WS-ALR-01). Calls a **heartbeat** link every N minutes as the dead-man switch (WS-ALR-04). |
| `keys` | Assistant keys (MB-2): made, listed and revoked in Settings › Assistants with a session only; `rz_` + 32 random bytes, stored as SHA-256 with an 8-character prefix to tell them apart, scope `mcp` (later `api`, `plugin`), last use noted at most once a minute. Never exported. |
| `mcp` | The MCP endpoint at `/mcp` (MB-2, Streamable HTTP, outside `/api/`): an assistant key in `Authorization: Bearer`, a foreign `Origin` refused, in-memory sessions bound to their key (revoking ends them at once). Read tools (`whats_due`, `find`, `get_plant`, `get_system`, `list_places`, `recent_activity`), write tools that take ids only and call the same services as the app (care, readings, tasks, reminders, journal, stage, harvest, rooms, systems, plants, moves, plant edits, health issues, treatments and scores, vessels, seed packets (list, add, update, use up, restore; sowing takes a packet), seed batches, species, reminders, room/rack/system edits) and `record_leak_test`, recorded only on the grower's own confirmation (MB design §6.6). The grow guides, water safety, build template and glossary as resources (copied into the image under `DOCS_DIR`) and three guided prompts. Deleting entries, empty rooms and unused seed packets, retiring systems and ending plants are confirmed by the grower in an elicitation form the server sends (refused without one). Never: photos, settings, notifications, keys, anything that moves water. **Standing rule:** every feature that lets the grower create, change or act on data in the app ships with the matching MCP tools in the same milestone, so assistants never fall behind the app; settings, notifications, keys, photos and anything that moves water stay app-only. |
| `activity` | Who changed what and why (MB): an actor context per request (session = you, a key = an assistant) overridden for nested automations (the reading check) and background work, `record()` in every write, `GET /api/activity`, "via …" on timelines. A coverage test calls every write route. |
| `backup` | Backup & restore (MI): one `.tar.gz` (manifest, data as JSON, photos) for downloads (`GET /api/backup`), the daily backup into `BACKUP_DIR` (time and keep N in Settings, last result, a failure alert) and restore (`POST /api/restore/preview`, `POST /api/restore`) into an empty instance only, all in one transaction; an older backup goes in at its own migration and the real migrations bring it forward. Secrets are never in a backup. Other writes answer 503 while a restore runs. |
| `offline` | Offline queue (MC): an `Idempotency-Key` header on the queued writes (care, readings, task done/snooze/skip, journal, photos) stores the key with its answer in the write's transaction, so a resend gets the first answer; keys kept 30 days. Task actions may carry `seen_at` and are refused (409, who and when) when the task was done since. Queued writes keep their `at`, capped to now. |
| `gear` | Equipment per room (lights, pumps, air pumps, fans, heaters; watts, hours per day, what each serves), the product shelf (role, container size, dose per litre and per stage, a container row per opened bottle, rough % left) and "what you used": product uses on care logs, treatments, new systems and sowing, written in the same transaction as the log, plus the dose calculator behind the prefill. No money fields (05 MF adds them). |
| `costs` | (built, MF) Purchases with lines, splits and receipts; prices into seed packets, shelf containers, equipment and bought plants; energy by fixed estimate with kWh price history (metered plugs: a hook only); harvest value from a market price per kg or piece with history; costs derived on read for the Costs page, the money cards and the MCP tools, never stored as totals; the currency setting ([design](../design/2026-11-26-costs-design.md)) |
| `maintenance` | Log entries (incl. every dose: product, ml, volume, pH/EC before and after), manual readings, "days since" |
| `care` | Care rules → tasks with due dates (refill, change, flush, clean, pH/EC adjust, calibrate, check, water, fertilize, repot, …) for systems, plants and propagation vessels, incl. **anything with no node** (§4a). Feeds the daily digest. |
| `automation` | **Addon orchestration** (§5). Disabled entirely until an addon is adopted. |
| `jobs` | Job queue per water mover. Tracks node `job/<mover>` messages. Raises a `warning` for any retained `running` job from a node that has been offline for more than 5 min. Enforces one job per reservoir at a time and quiet hours (WS-NOI-04). |
| `rpc` | `cmd` ↔ `cmd/result` by `req`, 30 s timeout |
| `safety-view` | Aggregates `safety` from all nodes. Flags bus disagreement (WS-BUS-03) and the dead-man check (WS-ALR-04). Attributes a bus trip to a tray in maintenance mode from the rack node's `safety.maintenance` array, so that trip is a `warning` (WS-ALR-01). |

## 3. Data model (sketch)

```
location(id, name, sort, notes)                                       -- a room
rack(id, location_id, name, dims_cm)
containment(id, rack_id, tier: t1|t2, capacity_l, serves jsonb)
equipment(id, location_id, rack_id?, kind: light|pump|air_pump|fan|heater|other, name, power: fixed|none|metered, watts?, hours_per_day?, in_use_since, notes?, status: active|retired, retired_at?, created_at)   -- 07 §0; `power`, `watts`, `hours_per_day`, `in_use_since` and `retired_at` feed costs (05 MF); `metered` is stored only until M3; M3 adds `alarm`, `light_group_id`, `plug_entity`, `mount`, `scene_pos`
equipment_serves(equipment_id, target_type: system|vessel|plant, target_id)   -- PK is all three; same room as the equipment
product(id, name, product_role: nutrient|supplement|ph_down|ph_up|sanitiser|pest|medium|other, unit: ml|l|g|kg|pcs, dose_per_l?, dose_by_stage jsonb, notes?, archived_at?, created_at)   -- the grower's shelf; doses are in the small unit (ml, g, pcs) per litre
product_container(id, product_id, size, opened_on, created_at)   -- one row per opened bottle or bag, size in the product's unit; the latest `opened_on` is the open one
product_use(id, product_id, container_id, amount, time, target_type: system|vessel|plant|batch, target_id, maintenance_id?, treatment_id?, context: care|treatment|setup|sowing|other, note?, created_at)   -- amount in the small unit; the log's uses are deleted with it (cascade); `container_id` is the container open at `time`
purchase(id, bought_on, shop?, note?, created_at)   -- one shop trip or order; receipts are `photo` rows with owner type `purchase`; deleting it removes its lines, shares and receipts, and containers that pointed at one of its lines keep their uses with no cost
purchase_line(id, purchase_id, position, what, amount_minor, quantity, link_type?: packet|product|equipment|plant, link_id?, split_mode?: even|percent|amount|ratio)   -- amount is the line total in minor units; at most one line per packet, equipment or plant (unique on link); deleting a packet, equipment or plant with a price removes its line (and an emptied purchase); removing, relinking or lowering the quantity of a product line with priced open containers is a 409 (a container's price is set with `PATCH /api/products/:id/containers/:cid`); a product on a purchase can't be deleted (archive it); a PATCH keeps the fields a kept line leaves out; no purchase day after today
purchase_share(line_id, target_type: plant|system|vessel|room|batch, target_id, typed?, share_minor)   -- PK is line + target; shares add up to the line (largest remainder); `typed` is what the grower entered, for the form; no shares = general spending
energy_price(id, from_on unique, per_kwh numeric(12,4))   -- history; a day uses the latest price with `from_on` on or before it, none = kWh but no money
market_price(id, species_id, from_on, per_kg?, per_piece?)   -- history like energy_price, unique per species and day
equipment_period(id, equipment_id, starts_at, active, power, watts?, hours_per_day?, serves jsonb)   -- a copy of what electricity is worked out from, written on every change to power, watts, hours, serves or retired/restored; a day uses the latest period starting on or before it (the latest change on a day wins that day), so a change never rewrites past days
-- columns added by costs: `product_container.purchase_line_id?` (set null when the line goes), `harvest.value_minor?` (a value the grower typed, beats the market price), `seed_batch.done_at?` (when the grower marked the batch done; its seed cost stops being spread); setting `currency` (ISO 4217, from the request's locale until set; a change must be one of `CURRENCIES` in `@rhizel/shared`, the codes in use today without metals, funds, test or withdrawn codes; a code saved earlier still reads)
light_group(id, rack_id, name, plug_entity, dim_entity?, schedule jsonb)
system(id, location_id, rack_id?, type, template_version, name, status: commissioning|active|retired, container jsonb, layout jsonb, water_risk_override: none|static|active|null, is_test, notes?, retired_at?)   -- container + layout live here; sites hang off the system. rack_id set ⇒ location_id = the rack's. `template_version` is added at M6. App v1 accepts only `static` or null for `water_risk_override`; `active` comes with M7
reservoir(id, system_id, name (defaults to the system name), volume_l, volume_curve jsonb, targets_mode: intersect|manual)   -- `volume_curve` is added at M8 and `targets_mode` at M5. Single-container systems: volume_l follows system.container.volume_l (same transaction); multi-container (RDWC) revisited at M7
site(id, system_id, reservoir_id?, site_key, pos jsonb, status: active|removed)   -- `pos` is added at M6. reservoir_id is null for soil_pot; "empty" = no open placement (derived, not a status)
plant(id, name, species_id, cultivar, origin: seed|cutting|division|bought, origin_batch_id?, parent_plant_id?, acquired_at, status: alive|dead|given_away|composted|lost, ended_at?, end_reason?, care_overrides jsonb)
placement(plant_id, target_type: site|vessel, target_id, valid_from, valid_to?)   -- several plants per site/vessel allowed
plant_stage(plant_id, stage, time)
harvest(id, plant_id, time, count?, weight_g?, quality?, note)
health_issue(id, plant_id, kind: pest|disease|deficiency|damage|other, name, severity, started_at, resolved_at?, note)
treatment(id, health_issue_id, time, what, note)
health_score(plant_id, time, score)                                   -- 1–5
journal_entry(id, plant_id, time, text)
vessel(id, location_id, name, kind, medium, status: active|archived)  -- propagation
seed_batch(id, vessel_id, species_id, cultivar, seed_source, sown_at, sown_count, pretreatment jsonb, status: active|done)
batch_count(batch_id, time, sprouted, alive)
species(id, source: builtin|user, data jsonb, file_hash?, edited_at?)   -- data = the species document (names, kind: hydro|soil|both, stages, profiles); builtin rows sync from data/species/*.yaml (D20)
photo(id, owner_type, owner_id, taken_at, file, thumb, caption)
tank(id, rack_id, kind: clean|dirty|dose_bottle, liquid?, capacity_l)
node(id, role, name, status: waiting|attached|removed, simulated, sim jsonb?, power: usb|battery, report_s?, last_meta jsonb, conn, conn_at, next_wake_at?, last_seen_at?, bad_count, bad_last jsonb?, credential: app|outside, rack_id?, scene_pos?, scene_rot?, removed_at?)   -- built at M2 (rack and scene fields come with M5/M6)
entity(node_id, entity_id, kind, class, unit, meta jsonb, first_seen_at, gone_at?)
binding(node_id, entity_id, target_type: reservoir|system|rack|tank, target_id, role, valid_from, valid_to?)   -- M2 uses reservoir|system
node_config(node_id, rev, desired jsonb, desired_at, reported_rev?, reported jsonb?, reported_at?, rejected jsonb?)   -- M2
sample_5m / sample_1h(bucket, node_id, entity_id, avg, min, max, n)   -- hypertables filled by the server every 5 min; 5-min kept a year, hourly forever
sample(time, node_id, entity_id, value, quality, data jsonb?)       -- hypertable, kept 30 days, compressed after 7; booleans 1/0; volts in data
node_event(time, node_id, type, entity_id?, data jsonb)             -- node events + came_online / went_offline / config_applied
job(id, node_id, type, target_id, args jsonb, state, run_level, created_by: user|automation, reason?, started_at, ended_at)
target(reservoir_id, metric, min, max, warn_band, min_duration_s, enabled)
alert(id, scope_type, scope_id, kind, severity, opened_at, closed_at?, acked_at?, last_value)
maintenance(id, scope_type: system|reservoir|site|plant|vessel|node|equipment, scope_id, kind, time, data jsonb, note, source: user|automation|node|assistant)
manual_reading(id, scope_type: system|reservoir|site|plant|vessel, scope_id, time, metric, value, note)   -- pen checks, systems without a node
care_rule(id, scope_type: reservoir|site|plant|vessel|node|equipment|system, scope_id, kind, trigger jsonb, lead_time_s, enabled, source: template|user)
task(id, rule_id?, scope_type, scope_id, kind, due_at, state: open|done|snoozed|skipped, snoozed_until?, text, suggestion jsonb, done_at?, maintenance_id?)
push_device(id, endpoint unique, p256dh, auth, label, topics jsonb, created_at, ok_at?, error?, error_at?)   -- web push; 404/410 from the push service deletes the row
notify_target(id, name, url, topics jsonb, enabled, ok_at?, error?, error_at?)   -- an Apprise service; url is secret (never returned, never exported)
notify_log(key, state: sent|empty|failed, attempts, updated_at, detail jsonb)   -- key "digest:<local date>": one digest a day
calibration(id, node_id, entity_id, time, points jsonb, slope_pct?)
safety_test(id, node_id, entity_id, time, result)                   -- WS-VER-02
commissioning(id, system_id?, node_id?, kind: leak_test|t2_worksheet|sensor_checklist, passed_at, note, data jsonb)   -- exactly one of system_id/node_id is set (the column is still `device_id` in the app v1 code; it's renamed when M5 adds nodes). System items: `leak_test` (WS-VER-01 wet test) and `t2_worksheet` (T2 containment exists + §8 worksheet done, M7). Node items: `sensor_checklist` (WS-VER-01b). `data` holds e.g. `{ own_alarm: true }` for an off-rack `static` leak test. A leak test is **stale** when it predates the latest container change or the latest return to `commissioning` (06 WS-VER-01): a re-entry to `static` from `none` needs a new one, while a container change on an `active` system only shows a re-test warning. Created in full by app v1; `node_id` is unused until M5
access_key(id, name, prefix, hash unique, scopes text[], created_at, last_used_at?, revoked_at?)   -- MB-2; hash = SHA-256 of the whole key, never returned or exported; active names unique ignoring case
activity(id, time, actor_type: user|assistant|automation|system, actor_id?, actor_label, action, target_type?, target_id?, target_label?, entry_type?, entry_id?, place_id?, data jsonb, reason jsonb?, group_id?)   -- add-only (a trigger rejects UPDATE/DELETE), written by record() in the same transaction as every change (MB); target_label is the name at the time; entry_type matches the timeline event id prefix; reason = an automation's inputs; group_id ties one action's entries (a reading and the tasks it opened, an import)
system_log(id, system_id, time, kind: override_changed|status_changed|layout_changed|container_changed|leak_test, data jsonb)   -- written in the same transaction as the change; plan 3's maintenance timeline shows these
-- water risk (06 §2): effective level = computed level (type + container volume_l as free-water volume + bound addons; `soil_pot` is always `none`), raised by water_risk_override if that is stricter. The hand override can't go below the computed level; clearing it returns to the computed level (allowed, logged as `override_changed`). A container change can lower the computed level. A system at effective level `active` reaches status `active` only with both a `leak_test` and a `t2_worksheet` item; any rise to `active` returns it to `commissioning` (06 §2, WS-VER-01).
```

**Targets attach to reservoirs, not nodes**, so swapping a node keeps them. Readings are shown per reservoir by resolving the bindings at that point in time. Reservoir targets default to the intersection of its plants' effective care profiles (species stage profile + plant overrides). Retention: raw samples 30 days, 5-min aggregates 1 year, hourly forever.

## 4. Targets & alerting

- Per-reservoir `min`/`max`, optional warn band, `min_duration_s` (default 10 min for chemistry, 0 for safety), and 5% hysteresis.
- Built-in alerts: everything from WS-ALR-*, plus `node_offline` (for a battery node: nothing heard for **2 × `report_s` + 5 min**, since it sleeps between reports), `battery_low` (20 %), `stale_entity` (staleness also scales with `report_s` on battery nodes), `uncalibrated`, `calibration_due` (pH > 21 days), `probe_slope_low`, `pen_mismatch`, `air_pump_not_running`, `flow_fault`, `level_low`, `level_critical`, `suspected_leak` (WS-DET-05), `sensor_test_due` (WS-VER-02), `config_out_of_sync` (for a battery node only once a wake has passed without the matching `reported` rev; until then the app shows "applies at the next wake, about HH:MM"), `cap_reached`, `job_failed`, `tank_empty/full`, `maintenance_expiring` (5 min before, with an "Extend 30 min" action; WS-MNT-03).
- Severities: `info`, `warning`, `critical`. Critical alerts ignore quiet hours and re-notify until acked.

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

The water °C column is the ideal range shown on charts. **Water-temperature alerts** use the realistic indoor defaults instead (warn 24 °C, critical 26 °C, Q6), so they don't fire all the time in a heated home.

## 4a. Care tasks & reminders

Tells the user **what to do and when** for every reservoir, plant and node. It also covers **everything with no node at all**: a Kratky bucket, a houseplant in a hydroculture pot (e.g. LENI, with a float indicator), soil pots, plants living in water, and propagation vessels. Alerts (§4) say "something is wrong now". Tasks say "this is due". A task is advice only. If an addon policy (§5) is enabled for the same job, the policy replaces the task.

**Concepts**
- **Care rule:** scope (reservoir, site, plant, propagation vessel, node, equipment, or system) + kind + trigger + lead time. The system template creates default rules (below). Every rule can be edited, disabled or added per reservoir or plant.
- **Task:** one concrete instance with a due date: `open → done | snoozed | skipped`. Marking it **done** creates a `maintenance` entry, optionally with values (pH/EC measured, litres added, ml dosed). That entry resets interval rules and feeds the estimates.

**Kinds:** `refill` / `top_up`, `reservoir_change`, `flush`, `clean`, `ph_adjust` (up/down), `ec_adjust` (add nutrients / dilute), `calibrate`, `check` (look at the level indicator, the roots, for pests), `stage` (e.g. "lower to NORMAL", "raise EC toward fruiting"), `water` (soil), `fertilize`, `repot`, `rotate`, `wipe_leaves`, `prune`, `treat`, `custom`.

**Triggers**
| Trigger | Example | Works without a node |
|---|---|---|
| Interval since the last matching maintenance | Change every 14 d. Flush every 4–6 weeks. Calibrate pH every 21 d. | ✔ |
| Sensor / alert | `level_low` → refill. pH 6.6 > 6.3 → "add ~1.2 ml pH-down to 18 L". | — |
| Estimate | Kratky: litres per day, learned from logged refills → "the Kratky bucket reaches MIN around Thursday" | ✔ |
| Stage / date | 10 d after transplant: "check the roots, lower to NORMAL once they reach the water" | ✔ |
| Manual reading | The user logs pH 6.7 while mixing → an immediate `ph_adjust` task | ✔ |
| Custom one-off / recurring | "Wipe the houseplant's leaves every 3 weeks" | ✔ |

**Generic rule (WS-DET-09):** every system at water-risk level `static` gets the task **"check that every tray is dry"** every 2 d while no rack-node leak probe covers it (06 §3).

**Template defaults**
| System | Default rules |
|---|---|
| `dwc` with a node | Sensor-driven refill and pH/EC tasks. Change every 14 d. Calibrate every 21 d. Clean the air stones between grows. **While any plant placed in this reservoir is at the `seedling` stage:** check the level every 2 d, because the fixed level sensors sit at the established-plant marks and don't see a drop from SEEDLING to NORMAL (01 §2). |
| `dwc` before its node exists | Check the level and pH/EC every 3 d. Change every 14 d. |
| `soil_pot` / `hydroculture` / `kratky` / `water_culture` with a pot node | The node's reading makes the task due instead of the interval (01 §2a): water when dry, refill 2–3 d after MIN, refill when the roots-dry float drops, top up at the top-up float. The interval stays as a fallback while the node is offline or its binding hasn't passed WS-VER-01b. Everything else as below. |
| `kratky` | Check the level weekly. Top up **only to the mark below the net pot**, never to full once the roots have an air zone. Full change/flush every 4–6 weeks. |
| `hydroculture` | Check the indicator every 5–7 d. At MIN, a two-step task: **wait 2–3 d → refill to OPT**. Flush every 4–6 weeks. |
| `soil_pot` | Water every N days (species default, then learned from logged waterings). Fertilize every N weeks in the growing season. Check for pests every 2 weeks. Repot, prune, clean and wipe leaves: logged when done, **no reminder** by default. |
| `water_culture` | Change the water every 7 d. Top up as needed. |
| Propagation vessel | Change the water (water/LECA), mist (cubes), check for roots. |

**Amounts:** when the reservoir volume is known, the task text includes **litres to top up** (app v1). Every dose is logged (product, ml, volume, pH/EC before and after). **Suggested ml** of A/B for the target EC and of pH-down come later, computed from that logged history (same formulas as the doser).

**Notifications** (through `notify`)
- **Daily digest** at a user-chosen time: everything due today, with overdue items first. This is the "What should I do today?" list.
- Sensor-driven tasks at `warning` go out immediately. Critical problems stay alerts (§4), never tasks.
- Every notification **deep-links** to the task, where Done is one tap (with an optional quick-log form for values). **PWA push on Android** also shows Done · Snooze 1 d buttons; Apprise services can't.
- Overdue tasks come back in the next digest. After a configurable number of days (`escalate_after_days`, default 3) they become a `warning`: in v1 that is the digest's priority (Apprise type `warning`, web push urgency `high`, the title counts the late ones), never extra messages.
- Reminders respect quiet hours. They're never critical.

**Learning:** estimate triggers use the maintenance and manual-reading history (litres added vs days between refills), smoothed with an exponential moving average so they follow the seasons. The more you log, the better the "due" dates get.

**UI:** a Tasks page (Today · Upcoming · Overdue), task chips on reservoir and plant cards, one-tap complete, and a rule editor per reservoir or plant.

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

React + Vite, TanStack Query, uPlot. Live updates over WebSocket. Mobile-first, installable **PWA**. English only for now, with every UI string in one place.

1. **Scene (3D), the 3D plugin (M6, 05-roadmap MD):** a separate service with react-three-fiber + drei, opened from the app's Plugins section; it reads the API. Nothing about safety lives only here. A procedural rack, trays, the light frame and fixtures (overhead panels, vertical tower bars). Systems are generated from template + `hint` (bucket, rect box, tower, NFT channels, RDWC with pipes, doser with bottles, exchanger with Clean/Dirty tanks).
   - Water fill shows level or volume. Tint follows the worst alert. Badges show pH and EC.
   - The light glows when on. Pumps animate when running. A **leak flashes red on the exact tray**.
   - Click → side panel: live values, 24 h sparklines, alerts, "days since" chips, quick actions (identify, override, log maintenance, start a job).
   - Edit mode: drag onto shelves, with snapping.
2. **Dashboard (2D):** card grid per reservoir. Fallback for weak phones.
3. **Safety:** rack-wide safety state, bus state per node, **maintenance mode** per tray (start / extend / end, countdown, also as a quick action on each container in the dashboard), last sensor test per probe, guided monthly test (WS-VER-02), commissioning checklists (WS-VER-01, WS-VER-01b), and a persistent banner while no push channel works (WS-ALR-05).
4. **Reservoir detail:** charts, targets (by default the intersection of its plants' effective care profiles, with a warning when they conflict), a **site map** (grid, tower faces or single; click a pot to see or place its plants; harvests are logged on a plant in the site; a site with no open placement shows as empty), maintenance timeline, automation policies + decision log.
5. **Node detail:** entities, bindings, calibration wizard (live stability), schedules, caps (raising one asks you to press the node's button within 60 s, WS-STP-02), run level, config sync, firmware.
6. **Jobs:** queue and history. Approve or cancel (`confirm` run level).
7. **Today / Tasks** (§4a; Today is the default landing page), **Alerts**, **Maintenance**, **Discovery/adoption wizard**, **Settings** (notification channels with **Send test**, digest time, quiet hours, units, timezone (this setting wins for the digest and quiet hours; the server's `TZ` env var is only the default until it's set), TDS scale, species editor, export CSV/JSON).
8. **Plants:** grid/list filtered by room, system, species and status. **Plant detail:** timeline (stages, moves, photos, journal, health, harvests, care done, the reservoir's events), harvest stats, health issues, care profile + overrides. **Add plant:** one short form (what, origin, where now, stage).
9. **Places:** rooms → racks → systems → sites, including soil pots and other systems off the rack.
10. **Propagation:** vessels, seed batches, sprout counts, graduate wizard.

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
- **Assistant keys** (built, MB-2): long and random, stored as SHA-256, scoped (`mcp`, later `api`, `plugin`), revocable, shown once. A session cookie alone never authorises `/mcp`, and an `Origin` header other than `PUBLIC_BASE_URL`'s is refused (DNS rebinding). Revoking a key ends its open MCP sessions at once.
- **Activity log** (MB-1): every change says who made it (you, which key, which automation), so a misuse can be traced afterwards. Add-only.
- Secrets (notification links, push keys, key hashes) are never returned by the API, never exported, never written to the activity log or the server log (a failed query is logged without its values).

**3. MQTT (M2+).** One login per node (`XXXX-XXXX`, made by the app or `deploy/add-node.sh`) and one fixed rule set for every node, kept by Mosquitto's dynamic security plugin: a node writes only its own topics (03 §1). The server's admin login (`rhizel-server`, `MQTT_ADMIN_PASSWORD`) manages logins; logins live in the broker's volume, never in the app's backups (a restore onto a new broker asks for new passwords). Simulated nodes' logins are marked with the instance that made them, so two Rhizels sharing a broker never clean up each other's. The broker is reachable only from the nodes' network segment and the server, never from the main LAN; it has no TLS.

**4. The network (the owner's setup; recommended).**
- Put nodes, smart plugs and the broker on their own IoT network (VLAN or separate Wi-Fi). The main network reaches only the app's HTTPS port. Other services sit where they can't reach the IoT segment.
- **Smart plugs:** turn on their own authentication (several models ship without it), keep their firmware updated, use the local API only, no vendor cloud.

**5. The server and its code.**
- The image is distroless and runs as a non-root user with no shell. Secrets come from the environment or the database, never from the repo.
- **Dependencies:** Dependabot (npm via pnpm, the Dockerfile and Compose base images, GitHub Actions), grouped into one weekly pull request per ecosystem, with security updates as they come. CI runs on those pull requests and runs `pnpm audit --audit-level=high` to flag known holes. A Dependabot PR is the one exception to "push straight to main".
- Backups (database dump + photo volume) are kept off the server box.

**6. Out of scope for now.** Internet exposure, and with it claude.ai or phone-app connectors (they need a public HTTPS endpoint and OAuth; MB design §6.7). Multi-user accounts.
