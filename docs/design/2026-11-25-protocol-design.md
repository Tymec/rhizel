# Protocol end to end (M2)

> **Status:** Built · 2026-11-26 · milestone M2 (with simulated nodes) · Historical record: code and docs/spec are the source of truth.

The contract changes below were applied to [03](../spec/03-mqtt-protocol.md); 03 and `packages/protocol` are the
source of truth. As built: the server's status is plain `online` / `offline` (no `ServerStatusSchema`), the
compose file pins `eclipse-mosquitto:2.1.x`, and the registry lives in `server/src/nodes/`. Charts, alerts and
live push (listed below as later) came with M5a: see the [M5a design](2026-11-28-m5a-sensors-design.md).

## Why

Everything between a node's MQTT messages and the app has to work before the hardware does, so that the owner's
firmware has a fixed contract to target and M5 (nodes in the app) has something real to build on. Hardware is
slow to iterate; the server side shouldn't wait for it. Simulated nodes let the whole path, and later M5 and MG,
be built and tried on the live instance before a single board is soldered, and a fault script lets the grower
throw bad values at it ("water temperature is suddenly 50 °C") and see what the app does.

**Goals:**
- `packages/protocol`: v1 Zod schemas for every topic and payload in `docs/spec/03-mqtt-protocol.md`, topic
  helpers, JSON Schema export, and fixtures that firmware messages can be checked against.
- Mosquitto in the compose stack: a login per node, a node writes only its own topics (03 §1).
- **Pairing like a smart-home app:** Settings › Nodes › Add a node finds a node in setup mode over **Bluetooth**
  (Chrome on Android and desktop; Web Serial over USB on a PC), makes its login, sends it the Wi-Fi, broker and
  login, waits for it to connect and attaches it, in one flow with nothing typed but the Wi-Fi password.
  **Fallback** where Bluetooth isn't there (iPhone, Firefox, a node without BLE): the app makes the login and shows
  a **setup code** (text and QR) that goes into the node's setup page; the password inside it (`K7QM-4XHT` style)
  is shown once. `deploy/add-node.sh` makes a login from the shell when the app is down.
- **Attach only:** a connected node shows as *Waiting*; attaching it to a system binds its known sensors to that
  system (its reservoir, or the system itself when it has none). The full adoption wizard stays in M5.
- The server takes in MQTT itself and stores samples in a Timescale hypertable (raw 30 days, 5-minute averages a
  year, hourly forever; 04 §3).
- Node values on their system: the readings card shows node values next to hand-logged ones; a node card shows
  online / asleep / offline, **last online**, next wake and **battery**.
- **Wake interval** for battery nodes in the app (1 min – 24 h), sent in `config/desired`, with "applies at next
  wake" until the node reports it.
- **Simulated nodes** (developer mode): a unit node and a pot node that behave like the firmware spec, drift, and
  react to logged care; fenced away from real data.
- **Fault script:** `pnpm sim …` drives simulated nodes through the app's API (set a value, drop a sensor, go
  offline, send a broken message, run a timed scenario file).
- Assistants (MCP) can read nodes and their values, and attach, detach, rename and set the wake interval.

**Non-goals (M5 or later):**
- Tasks, alerts or notifications from node values (`node_offline`, `battery_low`, out-of-range). M2 only shows.
- Charts. The node page shows latest values and simple 24 h min / average / max.
- The adoption wizard: rack position, the WS-VER-01b sensor checklist, the push-ready gate, per-entity binding.
- Jobs, `cmd` / `cmd/result` RPC, calibration, safety, maintenance mode, OTA, `e/+/set`.
- TLS on MQTT (the broker lives on the nodes' network only; 04 §8.4).
- Home Assistant, the public API (MD).
- Firmware. The owner writes all of it; this milestone only fixes the contract and tools to check against it.

**Anti-goals:**
- Simulated values leaking into real data: exports, backups, the digest, real systems.
- A bad message, a flood or a broker outage crashing or stalling the server.
- Broker logins depending on the server being up (nodes read each other's state for interlocks; 03 §1).
- Changing the firmware contract without the owner seeing it: every change to `03-mqtt-protocol.md` is listed
  under "Contract changes" below.
- A node with a leak sensor or a water mover getting attached without the M5 checks (WS-ALR-05, WS-VER-01b).

## Approaches considered

**How much adoption goes into M2.** (a) **Attach only** (picked): pick a system, known sensors bind
automatically, the rest stays unbound; meets M2's "shows the readings on its system". (b) No attaching, readings
only on a node page: cheaper, but M2 wouldn't meet its own goal. (c) The full M5 wizard now: much bigger and pulls
in the safety rules. The owner picked (a).

**Where simulated nodes may run.** (a) Dev stacks only. (b) **Also on the live instance, fenced** (picked):
marked simulated, attach only to systems marked as test, their data stays out of exports, backups and the digest,
removing one deletes its data. The live instance is the owner's daily regression check, so trying M5 there before
the hardware arrives is the realistic test.

**Where node logins come from.** (a) **In the app** (picked as the main way): Add a node shows a generated
password once; the server manages the broker's logins, so simulated nodes get real logins and test the access
rules too. (b) **A shell script** (also built, as the fallback): `deploy/add-node.sh <id>`. The owner wanted both.

**How a node gets its login (pairing).** (a) **Bluetooth from the app, Improv Wi-Fi** (picked for Android and
desktop Chrome): Web Bluetooth finds nodes advertising the Improv service, reads the node id from its device info,
and sends the Wi-Fi and broker login; the same protocol runs over Web Serial when the node is on USB. Seamless, but
needs BLE in the firmware's setup mode and Chrome. (b) **A setup code** (picked as the fallback): one code with the
broker address and login, pasted or scanned into the node's setup page. Little firmware, but the grower still joins
the node's setup network. (c) A shared "enrol" login that receives its own login over MQTT: weakens the broker's
rules (every unpaired node could read the replies) and still needs Wi-Fi from somewhere. The owner picked (a) with
(b) as the fallback; the captive portal (FW-BOOT-01) stays for both.

**How the broker learns logins.** (a) A password file the server rewrites: Mosquitto only rereads it on SIGHUP,
which another container can't send without the Docker socket. (b) An auth plugin that asks the server
(mosquitto-go-auth with an HTTP backend): logins and node-to-node interlock reads would stop working whenever the
server is down. (c) **Mosquitto's dynamic security plugin** (picked): logins and access rules live in the
broker's own file and are changed over MQTT by the server's admin login. The broker keeps working without the
server, and the script can use `mosquitto_ctrl`. Every node gets the same rule set from one template (its own
`rhizel/<id>/#` to write, the shared read topics), so the rules still never follow runtime bindings, which is the
point of the "static ACL" in 03 §1.

**Where the simulator runs and how the fault script reaches it.** (a) **Inside the server, driven through the
app's API** (picked): the simulator connects to the broker with each simulated node's own login; `pnpm sim`
calls `/api/dev/…` with an assistant key that has a new `dev` scope. Works against the live instance from the
owner's PC without opening the broker, and every injected fault is in Activity. (b) A standalone simulator
connecting to the broker: closer to real hardware, but the PC would need broker access, against 04 §8.

**Rollups.** (a) Timescale continuous aggregates: can't be created inside the migration transaction, and they
can't be restored by plain inserts. (b) **Own rollup tables** (picked): `sample_5m` and `sample_1h` hypertables
filled by a server job every 5 minutes, with Timescale retention and compression policies. Plain tables back up
and restore like everything else.

## Contract changes (`docs/spec/03-mqtt-protocol.md`, for the owner's firmware)

1. **`status` carries a time.** Battery: `{ "state": "asleep", "ts": 1794650000, "next_wake": 1794660800 }`, where
   `ts` is when it went to sleep (its "last online"). Mains nodes may publish `{ "state": "online", "ts": … }`; the
   plain strings `online` / `offline` stay valid, and the LWT stays the plain `offline` (its time is when the server
   got it).
2. **Battery entity.** `e/battery/state` = `{ "val": 82, "volts": 3.91, "q": "ok", "ts": … }`, `class: "battery"`,
   `unit: "%"`. `volts` is optional.
3. **Pot-node entity names** (01 §2a has the parts, not the names): `air_temp` (`class: temperature`, °C),
   `air_rh` (`humidity`, %), `light` (`illuminance`, lux), `soil_moisture` (`moisture`, %), `soil_temp`
   (`temperature`), `water_temp`, and the floats `level_min`, `level_roots_dry`, `level_top_up`
   (`binary_sensor`, `water_level`). Unit node: `ph` (`ph`), `ec` (`ec`, mS/cm), `tds` (`tds`, ppm), `water_temp`
   (`temperature`), `level_low`, `level_critical` (`binary_sensor`, `water_level`). Anything else is still accepted
   and shown generically.
4. **Logins.** The MQTT user name is the node id (`rz-unit-a1b2c3`); the password is 8 characters, `XXXX-XXXX`,
   from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, sent as typed. FW-BOOT-01 can prefill the user field with the node's id.
   §1's "static ACL" wording becomes "one fixed rule set per node, kept by the broker's dynamic security plugin".
5. **`config/desired.rev` is the Unix time (seconds) of the change**, so it only ever goes up, also after a
   restore or when a removed node is added again. A node applies any `rev` other than the one it last applied and
   echoes it in `reported` (no "newer than" comparison needed in firmware).

6. **Bluetooth setup (Improv Wi-Fi over BLE, and over serial on USB).** In setup mode (first boot, FW-BOOT-01;
   a battery node's 3 s hold, FW-PWR-02) the node advertises the standard Improv service with the local name
   `rhizel-<id>`; its *device info* answer carries the node id as the device name and the firmware version. Before
   the standard *Wi-Fi settings* command the app sends one vendor command, **`0xE0` "Rhizel broker"**, whose
   strings are `host`, `port`, `user` (the node id), `password`, `tz`; the node stores them and answers OK. Then the
   Wi-Fi settings; on success the node answers with its usual Improv result and connects to the broker. A node that
   gets Wi-Fi without `0xE0` keeps asking for the broker in its captive portal.
7. **Setup code** (the fallback, typed or scanned into the setup page's one "Setup code" field):
   `rz1:<host>:<port>:<password>` (the user is the node's own id, which the node knows), e.g.
   `rz1:192.0.2.10:1883:K7QM-4XHT`; the QR holds the same text. The portal keeps its separate fields as an
   advanced option.

Nothing else in 03 changes. Everything M2 doesn't use (jobs, cmd, safety, set) still gets schemas and fixtures,
so the firmware can be checked against all of it.

## Design

### 1. `packages/protocol`

A new workspace package `@rhizel/protocol` (same layout as `packages/shared`: Zod 4, vitest, `src/` in
development, `dist/` built).

- **Schemas**, one per payload in 03 §3: `MetaSchema`, `StatusSchema` (string or object form, normalised by a
  `parseStatus` helper to `{ state, ts?, next_wake? }`), `EntityStateSchema`, `EntitySetSchema`, `SafetySchema`,
  `EventSchema`, `JobSchema`, `ConfigDesiredSchema`, `ConfigReportedSchema`, `CmdSchema`, `CmdResultSchema`,
  `ServerStatusSchema`. Objects are loose (unknown fields pass and are kept). `kind` and `class` accept any
  string; the known values are exported as constants (`ENTITY_KINDS`, `KNOWN_CLASSES`) for icons and binding.
  Limits that protect the server: id patterns (`rz-<role>-<6 hex>`, entity ids `[a-z0-9_]{1,32}`), at most 64
  entities, payload ≤ 16 KB (checked before parsing), finite numbers only.
- **Topics:** `topic.meta(id)`, `topic.state(id, entity)`, … and `parseTopic(t)` →
  `{ node, kind: "meta" | "state" | …, entity?, mover? }` or `null`.
- **JSON Schema:** `pnpm -F @rhizel/protocol schemas` writes `packages/protocol/schema/*.json` with
  `z.toJSONSchema`; the files are committed and a test fails when they're out of date.
- **Fixtures:** `packages/protocol/fixtures/valid/<topic-kind>/*.json` and `fixtures/invalid/…`, each
  `{ "topic": "...", "payload": … }` (payload as JSON or a raw string for the malformed ones). Tests: every valid one
  parses, every invalid one fails for the reason in its name. They cover the examples in 03 and the contract
  changes above.
- **`validate` CLI:** `pnpm -F @rhizel/protocol validate <file|dir>` checks files of the same
  `{ topic, payload }` shape (or JSON lines captured from `mosquitto_sub -v`) and prints each failure with its
  path. This is what firmware CI calls later; the repo's CI runs the fixture tests now.

### 2. Broker

- `deploy/docker-compose.yml` gets `mosquitto` (`eclipse-mosquitto:2.1.x`, pinned like the other images),
  persistence on, a `mosquitto-data` volume for persistence and the dynamic security file, a `mem_limit`.
  1883 is published on `${MQTT_BIND_ADDR:-127.0.0.1}`, so it's off the LAN until the grower points it at the
  nodes' network; `deploy/README.md` explains the choices the same way it does for the app's port.
- `deploy/mosquitto/mosquitto.conf`: `listener 1883`, `allow_anonymous false`, the dynamic security plugin.
  `deploy/mosquitto/init.sh` (the container's entrypoint wrapper) creates the dynamic security file on first
  start from `MQTT_ADMIN_PASSWORD` in `.env`, with two roles:
  - `node` (template applied per client): write `rhizel/<id>/#` except `config/desired`, `e/+/set`, `cmd`;
    read its own `e/+/set`, `cmd`, `config/desired`, and everyone's `rhizel/+/e/+/state`, `rhizel/+/safety`,
    `rhizel/+/status`, `rhizel/+/job/+`. Dynamic security has no per-user pattern, so the server gives each client
    its own role built from this template.
  - `server`: read `rhizel/#`; write `rhizel/+/config/desired`, `rhizel/+/e/+/set`, `rhizel/+/cmd`,
    `rhizel/+/job/+` (to clear on retire), `rhizel/server/status`; plus the dynamic security control topic.
- The server logs in as `rhizel-server` with `MQTT_ADMIN_PASSWORD`, client id `rhizel-server-<instance>` (two
  Rhizels may share a broker). Every MQTT client keeps an error listener (a broker restart never ends the process);
  publishing while the broker is down answers 503 at once; on every (re)connect each node's config is sent again
  (a new rev when it changed while the broker was away). New env: `MQTT_URL` (e.g.
  `mqtt://mosquitto:1883`), `MQTT_ADMIN_PASSWORD`, and `NODE_MQTT_HOST` / `NODE_MQTT_PORT` (the broker as the
  nodes reach it, e.g. the host's address on the nodes' network; sent in pairing and setup codes). **Without `MQTT_URL` the app runs as today**: Settings › Nodes
  says the broker isn't set up and links to the README; no ingest, no simulator.
- `deploy/add-node.sh <id>` / `remove-node.sh <id>`: create or delete the client and its role with
  `docker compose exec mosquitto mosquitto_ctrl …`, print the password. The app shows such a node as soon as it
  connects (as Waiting, credential "made outside the app").

### 3. Data (migration `0016`, forward-only, safe on the populated database)

```
node(id text pk,                     -- the node id, rz-<role>-<mac6>; sims rz-<role>-<6 hex> made up
     name text?, role text, status: waiting|attached|removed,
     simulated bool default false, sim jsonb?,          -- sim kind, drift state, overrides
     power: usb|battery default usb, report_s int?,     -- from meta; report_s also from config/reported
     last_meta jsonb?, meta_at?,
     conn: online|offline|asleep|unknown default unknown, conn_at?, next_wake_at?,
     last_seen_at?,                                    -- any message from it
     bad_count int default 0, bad_last jsonb?,         -- { at, topic, error }, for firmware debugging
     credential: app|outside, credential_at?,
     created_at, removed_at?)
entity(node_id, entity_id, kind, class, unit?, meta jsonb, first_seen_at, gone_at?)   -- pk (node_id, entity_id)
binding(id, node_id, entity_id, target_type: reservoir|system, target_id, role, valid_from, valid_to?)
sample(time timestamptz, node_id, entity_id, value double?, quality text, data jsonb?)   -- hypertable, 1-day chunks
sample_5m / sample_1h(bucket, node_id, entity_id, avg, min, max, n)                      -- hypertables
node_event(id, time, node_id, type, entity_id?, data jsonb)
node_config(node_id pk, rev int, desired jsonb, desired_at, reported_rev int?, reported jsonb?,
            reported_at?, rejected jsonb?)
system.is_test bool default false
```

- `CREATE EXTENSION IF NOT EXISTS timescaledb` at the top (both the prod image and the test image are
  Timescale). Retention: `sample` 30 days, `sample_5m` 1 year, `sample_1h` none; compression on `sample` after
  7 days. A boolean value is stored as 1 / 0; extra fields (`volts`, a switch's `mode`) go in `data`.
- Primary key `(node_id, entity_id, time)` on `sample` so a node that re-sends the same buffered reading
  (FW-PWR-01) doesn't double it.
- **Backups and exports** carry `node`, `entity`, `binding`, `node_config`, `node_event`, `sample` (the
  ≤ 30 raw days) and `sample_1h`; `sample_5m` is rebuilt from `sample` after a restore. Rows of simulated nodes
  are left out everywhere. `is_test` systems are kept (they're the grower's own).
- Activity rows about simulated nodes (`sim.*`, and `node.*` whose target is a simulated node) are left out of
  exports and backups too (the table is add-only, so they stay in the live log).
- New activity actions: `node.add`, `node.update` (name, wake interval), `node.attach`, `node.detach`,
  `node.remove`, `node.password` (made new), `system.update` covers `is_test`, `sim.create`, `sim.remove`,
  `sim.inject` (each fault the script sends). Ingest itself writes no activity.

### 4. Ingest (`server/src/ingest/`, in the server process)

- `mqtt` (MQTT.js), client id `rhizel-server`, clean session off, QoS 1, reconnect with backoff; LWT and a retained
  `rhizel/server/status` (`online` / `offline`). Subscribes `rhizel/#`.
- Per message: size check → `parseTopic` → schema → handler. Anything that fails increments `bad_count`, stores
  `bad_last` (topic, short error, time) and logs at most once a minute per node. Messages from ids the server
  doesn't know: a retained `meta` creates the node as Waiting (credential `outside`); everything else is dropped.
  Removed nodes are ignored.
- `meta`: update the node, diff entities (new ones added, missing ones get `gone_at`; nothing is deleted).
- `status`: set `conn`, `conn_at`, `next_wake_at`. `last_seen_at` moves on every message.
- `e/<entity>/state`: buffered and written in batches (every second or 500 rows); `ts` from the node when it's
  believable (after 2024, at most 5 min ahead, within the 30-day raw retention), else the receive time; a retained
  replay without a usable `ts` is dropped (never stamped "now"). `last_seen_at` is written at most every 10 s per
  node; each node's messages queue in order, at most 1 000 waiting. The buffer is bounded (50 000 rows): past that, the oldest are
  dropped and counted in the log.
- `event`: stored in `node_event`. `config/reported`: stored; `rejected` from a `config_rejected` event.
- **Liveness of battery nodes** is computed, not stored: *asleep* until `next_wake_at` + max(2 min, 10 % of
  `report_s`), then *late*, and *offline* after two missed wakes. Mains nodes go by `status`.
- Rollups: the scheduler fills `sample_5m` and `sample_1h` every 5 minutes for closed buckets.
- **Safety fence at ingest:** a `meta` that adds a `leak` entity, a `pump` or a `water_mover` to an attached node
  never binds those entities, and the node page says "This node has sensors that need the full setup (M5)". Its
  other bindings stay. The same check runs at attach time (§6).
- **Logins vs the broker** (the broker's file is the truth for passwords; the database for which nodes exist). At
  start and every hour the server lists the broker's clients and reconciles: a simulated node without a client gets
  a new one (the server holds simulated passwords in `node.sim`); a client of a simulated node that no longer
  exists is deleted; a real node without a client shows "No login on the broker: make a new password" on its page
  and in Settings › Nodes. Real clients the database doesn't know are never deleted (the script makes those; they
  show up when they connect). After a restore, Settings › Data's result says that node logins live in the broker
  and that a new broker needs new passwords.
- `/api/health` adds `mqtt: "off" | "connected" | "down"`; its status code stays 200, so a broker outage doesn't
  fail a deploy check by itself.

### 5. Config to nodes (`server/src/nodes/config.ts`)

`config/desired` (retained) is built from: `name`, `tz` (the Settings timezone, as a POSIX string), and for battery
nodes `intervals.report_s`. A change bumps `rev` and republishes; a timezone change in Settings republishes every
node's. The node page shows "Applies at next wake (~17:20)" while `reported_rev < rev`, and a rejected config with
its reasons. Removing a node clears its retained `config/desired`. `rev` is the Unix time of the change (contract
change 5); two changes in one second take the last `rev` + 1.

### 6. Nodes in the app

- **Settings › Nodes** (new section): Waiting and Attached lists (removed nodes behind "Show removed"); each row
  name or id, role, online / asleep / offline, last online, battery. When `MQTT_URL` isn't set, the section says so.
- **Add a node** (one flow, a sheet on the phone, a dialog on a PC):
  1. "Put the node in setup mode" (first power-up, or hold the button 3 s on a battery node) → **Find nodes**
     (Web Bluetooth `requestDevice` filtered on the Improv service; on a PC also "Connected by USB" with Web
     Serial). The browser's own picker lists `rhizel-<id>` devices.
  2. The app reads the node id, the server makes the login (`POST /api/nodes`, the password goes back to this
     page only and is never shown), and the grower enters the **Wi-Fi** name and password (the name is
     remembered on this device, the password never stored).
  3. The app sends `0xE0` (broker address from `NODE_MQTT_HOST` / `NODE_MQTT_PORT`, the login, the POSIX tz),
     then the Wi-Fi settings; "Connecting…" until the node's first message reaches the server (polling
     `GET /api/nodes/:id`, 60 s, then a plain hint: Wi-Fi password, 2.4 GHz network, the broker's port).
  4. **Name it and pick a system** (the Attach step below), Done.
  Without Web Bluetooth (or when the grower taps "Use a setup code instead"): enter the id (shown in the setup
  network's name), the server makes the login, and the page shows the **setup code** and its QR plus the password
  part big ("You won't see it again"), with steps to join `rhizel-<id>` and paste it. The node then shows under
  Waiting with Attach. **Make a new password** on a node's page runs the same flow (Bluetooth or code).
  The Improv client lives in `web/src/nodes/improv.ts` (BLE and serial transports behind one interface), unit
  tested against a fake device.
- **Node page** (`/nodes/:id`): status line (online / asleep since 14:20, next wake ~17:20 / offline since …),
  battery (% and volts), firmware and hardware from `meta`, **Wake every** for battery nodes (15 min · 1 h · 3 h ·
  6 h · 24 h or custom, 1 min – 24 h), each entity with its latest value, quality and 24 h min / avg / max (unknown
  entities generically: id, class, value, unit), recent events, "Bad messages: 12, last 14:02: `e/ph/state`: val
  must be a number" with a clear button, and actions: rename, attach / detach, make a new password, remove.
- **Attach:** pick a system (active systems; simulated nodes only `is_test` ones). Known classes bind
  automatically: chemistry, water temperature and water level to the system's reservoir; climate, light, moisture,
  soil temperature and battery to the system. A unit node needs a system with a reservoir. Nodes whose `meta` has a
  `leak` entity or a `pump` / `water_mover` are refused with "This node needs the full setup, coming with M5". One
  system can have several nodes; a node is attached to one system at a time.
- **System page:** the readings card shows, per metric, the newest of the hand-logged and the node value, with
  where it came from ("node · 2 min ago" / "you · yesterday"); stale node values (older than 3 × their expected
  interval) are muted. Water levels show as chips on the node card (as on the approved mockups). Values count from
  when the node left any earlier system, so a battery node's readings from while it waited show on its first one.
  Entities a node adds to its meta after it's attached stay unbound until it's attached again (03 §4.5). A **node card** under it: name, status, last online,
  next wake, battery, and the values the readings card doesn't show (climate, light, moisture, unknown ones), with
  a link to the node page. Soil pots get the node card too. Display only: no tasks, no alerts.
- **Freshness:** M2 has no WebSocket. The node page, node card and readings card refetch every 5 s while visible
  (and on focus). Live push (04 §2's "WS fan-out", 04 §7's < 2 s) comes with M5's charts.
- **History:** node events that matter to a grower (came online, went offline, attached, config applied or
  rejected) join the system's history; individual samples don't.

### 7. Developer mode and simulated nodes (`server/src/sim/`)

- Settings › General gets **Developer mode** (a setting, off by default). On, it shows **Settings › Developer**,
  the **Test system** switch on a system's edit form, and the `dev` scope when making an assistant key.
- **Settings › Developer:** add a simulated unit node or pot node (soil preset), list them with attach / remove,
  and a reminder that the fault script exists (`pnpm sim --help`). Turning developer mode off stops the simulators;
  their nodes stay until removed.
- A simulated node is a normal `node` row with `simulated = true`, a made-up id (`rz-unit-<6 hex>`), and a real
  broker login made the same way. The simulator connects with it and follows the firmware spec: the unit node
  publishes `meta`, `status`, `ph` / `ec` every 60 s, `water_temp` on Δ 0.1 °C or 60 s, levels on change and every
  5 min, LWT `offline`. The pot node wakes every `report_s`, publishes its readings and `battery`, reads its retained
  `config/desired`, publishes `asleep` with `ts` and `next_wake`, and disconnects cleanly.
- **Behaviour:** pH drifts up slowly, EC drifts with evaporation, water temperature follows the time of day,
  the level drops over days; soil moisture dries over days, climate and light follow the day, the battery drains
  slowly. Logged care on its system nudges it: `ph_adjust` moves pH toward the logged "after" value, `ec_adjust`
  and `fertilize` raise EC, `top_up` refills the level and dilutes EC, `reservoir_change` resets, `water` wets the
  soil. State lives in `node.sim`, so a restart picks up where it left off.
- **Removing** a simulated node deletes its login, rows, bindings, samples and events.
- **Fence:** simulated nodes attach only to `is_test` systems (real nodes may attach to any system); a system
  can't be switched back from test while a simulated node is attached ("Detach the simulated node first"); test
  systems' care tasks stay in Today (marked "Test") but are left out of the daily digest and push; their rows are left out of exports and backups;
  test systems are marked "Test" wherever a system is listed. M2 sends nothing from node values, so the digest is
  untouched; M5 must keep simulated data out of real alerts unless a test system asks for them.

### 8. Fault script (`pnpm sim`)

`server/src/scripts/sim/` (TypeScript, run with `pnpm sim` from the repo root), reading `RHIZEL_URL` and `RHIZEL_KEY`
(an assistant key with the `dev` scope). It calls `/api/dev/sim/…`, which takes that key or a session and works
only while developer mode is on, and only on simulated nodes.

```
pnpm sim list
pnpm sim set <node> <entity> <value> [--for 10m] [--quality fault]
pnpm sim drift <node> <entity> <per-hour>           # change the drift
pnpm sim drop <node> <entity> [--for 30m]           # the sensor goes silent
pnpm sim offline <node> [--for 5m]                  # abrupt disconnect, LWT fires (pot: misses wakes)
pnpm sim online <node>
pnpm sim wake <node>                                # pot: wake now
pnpm sim raw <node> <topic-suffix> '<payload>'     # send anything, e.g. a broken message
pnpm sim reset <node>                               # clear overrides
pnpm sim run server/src/scripts/sim/scenarios/heatwave.yaml <node>  # timed steps of the commands above
```

`--for` expires on the server, so a fault ends even if the script is stopped. A scenario file is a list of
`{ at: "+5m", do: "set", node, entity, value, for? }` steps run by the script in order; Ctrl-C stops it and resets
what it set. `server/src/scripts/sim/scenarios/` ships a few: heat wave, pH crash, sensor dropout, node offline, a
broken payload.

### 9. Assistants (MCP)

Read: `list_nodes`, `get_node` (status, last online, battery, entities with latest values, config state, bad
messages) and node values in `get_system`. Write (same services as the app, ids only): `attach_node`,
`detach_node`, `update_node` (name, wake interval). App-only: adding a node and making a new password (they show
a secret), removing a node, developer mode and the simulator. Removing goes the way of keys: it revokes a login.

### 10. Docs

- `03-mqtt-protocol.md`: the contract changes above.
- `04-server.md`: the `ingest`, `registry`, `config` rows as built; `sim`; the data model lines; §8.3 on how
  logins are kept.
- `05-roadmap.md`: M2's row says attach only, simulated unit and pot nodes, the fault script.
- `deploy/README.md`: the broker, its port, `MQTT_ADMIN_PASSWORD`, adding a node from the app or the script.
- `CHANGELOG.md` "Coming next": nodes, simulated nodes.

## Left to the builder

- The exact Mosquitto image tag and how `init.sh` creates the dynamic security file (the plugin's own
  `plugin_opt_password_init_file` or `mosquitto_ctrl dynsec init`), as long as a fresh `docker compose up` works
  from `.env` alone.
- The dynamic security control calls (a small client in `server/src/ingest/broker.ts`).
- Drift curves and the scale of the care nudges, as long as they look plausible on a day's view.
- Mapping entity classes to the readings card's metrics (`ph` → pH, `ec` → EC, `temperature` on a
  reservoir-bound `water_temp` → water temperature).
- Test layout: protocol fixtures, ingest against a real broker in tests (a Mosquitto container like the test
  database), the simulator against a fake clock.
