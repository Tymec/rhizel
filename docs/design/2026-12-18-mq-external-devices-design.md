# External devices in over MQTT (MQ)

> **Status:** Built · 2026-12-18 · milestone MQ (released in 0.7.0) · Historical record: code and docs/spec are the source of truth.
> Builds on MZ (areas, gear data, light readings) and M2 (the broker, logins). Roadmap row MQ in
> [05](../spec/05-roadmap.md).

Builds on the broker and logins of M2 (`2025-11-25-protocol-design.md`), the sensor engine of M5a
(`2026-11-28-m5a-sensors-design.md`), gear as data and light readings (`2026-12-10-gear-data-design.md`, whose
"Ready for MQ" section this fills in) and Costs (`2026-11-26-costs-design.md`).

## Why

Many growers already own sensors and plugs that speak MQTT: a Zigbee light or climate sensor through Zigbee2MQTT, a
Shelly or Tasmota plug that measures what a lamp draws, an ESPHome board, or anything in Home Assistant. Today the
only way their numbers reach Rhizel is typing them in. A driver per maker would never end. MQTT is the common ground:
Rhizel listens to a topic, takes one value out of it and treats it like any other reading.

**Goals**
- Map a topic and a JSON path to a metric on an area, system, vessel, plant or piece of equipment: light (lux), air
  temperature, humidity, a heater's probe temperature, watts and on/off.
- Readings show and chart like node values and hand readings, in the places those already show.
- A plug's watts can count the equipment's electricity in Costs.
- Optional "tell me when it's outside" limits on temperature, humidity, probe and watts readings: normal warnings.
- Each publisher (a Zigbee2MQTT bridge, a plug, a bridge from another broker) gets its own broker login that can only
  write under its own topic prefix, never under `rhizel/`.
- A quiet device shows as stale. Nothing else happens.
- Test before saving: the last message on the topic and the value Rhizel would take out of it.
- Export, backup and restore carry devices, readings mappings, logins (without passwords) and the values.
- MCP tools in the same milestone.

**Non-goals**
- Control: switching or dimming anything (a later milestone; never a water pump, D9, and never a plug the rack node
  controls, D8).
- Auto-discovery (Home Assistant discovery, Zigbee2MQTT's device list). Mapped by hand; the topic browser (below)
  only lists what it hears and never makes a device.
- A Home Assistant integration (that is MD, the other direction). Home Assistant is never required.
- Water level, pH, EC or water temperature from external devices (see Decisions, D3).
- Care tasks from external readings other than a soil pot's soil moisture (below).

**Anti-goals**
- **An external reading as a safety input.** External values never reach an interlock, a cap, the safety engine, the
  Safety page, node health, a leak or level check, the WS-VER checks or anything else in [06](../spec/06-water-safety.md).
  This holds by construction (separate tables, a separate event, no safety metric in the metric list) and is
  guarded by a test (below).
- **A third party writing Rhizel's topics.** External logins can't write under `rhizel/`, and the app refuses to map
  a `rhizel/` topic, so no device can fake a node's state, safety or status.
- **Waking the grower for a quiet device.** Stale is a muted line, never an alert or notification.

## What a new user sees (and doesn't)

| Screen | Added | Hidden until |
|---|---|---|
| Settings › **External devices** (new section, under Nodes) | devices list with status, broker logins, Add device | the broker is configured (`MQTT_URL`) and the Sensor nodes extra is on |
| Room page, area header; system and vessel page | small value chips ("12.4k lx · 22.1 °C · 48 %") | a device reading is mapped there |
| Plant page | its light line can come from a sensor ("from Windowsill sensor") | a lux reading reaches the plant |
| Equipment page | a **Plug** line in Now ("41 W · On · 1 min ago"); This month says "counted by the plug" | a watts or on/off reading is mapped to it |
| Equipment sheet, Power | a third choice, **Counted by its plug** | a watts reading is mapped to it |
| Alerts | "Windowsill air 31.2 °C, above 30 °C" warnings | the grower sets limits on a reading |

No new tab, tile or onboarding step. A grower without a broker never sees any of it.

## Approaches considered

### Where values are stored
- **(picked) Their own hypertable `ext_sample`**, with 5-minute and hourly rollups like node samples. Values arrive
  every few seconds to minutes, so they need Timescale's retention and compression, and a separate table is the
  structural guard: code that reads `sample` (node values, the only input the rules engine's safety parts and the
  Safety page use) can't see them.
- Rejected: rows in `sample` under a made-up node id. Every query that reads node values would then have to
  remember to exclude them; one forgotten `WHERE` and an external value reaches a safety view.
- Rejected: rows in `env_reading`. That table is for hand readings (one row each, no retention, an activity entry,
  deletable); a plug reporting every 10 s would fill it and the Activity log.

### What a "device" is
- **(picked) A device is one topic** (`zigbee2mqtt/Windowsill sensor`, `tele/grow-plug/SENSOR`), with one or more
  **readings** (a JSON path → a metric on a target). One Zigbee sensor's message carries light, temperature and
  humidity; one Shelly status carries watts and on/off. This is the grower's mental model ("the windowsill sensor")
  and it subscribes once per topic.
- Rejected: one row per mapping with its own topic. The same topic repeated three times, three stale states for one
  device.

### Broker logins
- **(picked) Logins are separate from devices.** A login is per *publisher* (a Zigbee2MQTT bridge publishes for
  thirty devices; a bridge from another broker for everything it forwards), with one to four topic prefixes it may
  write and read. MQTT doesn't tell a subscriber who published a message, so tying a device to a login would promise
  something the broker can't check; the ACL is what holds.
- Rejected: a login per device. Wrong for Zigbee2MQTT and bridges, which are most setups.

### The server's connection
- **(picked) A second MQTT connection** (`rhizel-server-ext`, same server login, clean session) for external topics.
  A flood on an external topic then can't delay node messages on the node connection, a crash in external handling
  can't touch node ingest, and the subscription list is rebuilt from the database on every connect (a persistent
  session would keep subscriptions to topics no longer mapped).
- Rejected: the node connection. Simpler, but couples a third party's message rate to node ingest.

## Data model and migration

One forward-only migration, `0032_external_devices`: new tables, one hypertable with its rollups and policies, and
widened `CHECK`s on `alert`. No existing row changes; safe on a populated database.

```
ext_login                                  -- a broker login for an external publisher (no password stored)
  id uuid PK, name text NOT NULL, username text UNIQUE NOT NULL   -- 'ext-' + slug, e.g. ext-zigbee2mqtt
  prefixes text[] NOT NULL                 -- 1–4 topic prefixes it may write and read (prefix/#)
  created_at, password_set_at timestamptz
  CHECK username ~ '^ext-[a-z0-9-]{1,40}$'

ext_device                                 -- one topic
  id uuid PK, name text NOT NULL, aliases text[] NOT NULL DEFAULT '{}'
  topic text UNIQUE NOT NULL               -- exact, validated (below)
  enabled boolean NOT NULL DEFAULT true
  stale_after_s integer NOT NULL DEFAULT 7200   -- 300 … 604800
  on_words text[] NOT NULL DEFAULT '{on,true,1,open}', off_words text[] NOT NULL DEFAULT '{off,false,0,closed}'
  last_payload text NULL                   -- the newest message, cut to 2 KiB, for the test view
  last_at timestamptz NULL                 -- newest live (not retained) message
  bad_count integer NOT NULL DEFAULT 0, last_error text NULL, last_error_at timestamptz NULL
  created_at, updated_at

ext_mapping                                -- one reading taken out of a device's messages
  id uuid PK, device_id uuid FK → ext_device ON DELETE CASCADE
  path text NOT NULL DEFAULT ''            -- '' = the whole payload; else a.b[0]["c:d"] (below)
  metric text NOT NULL                     -- lux | air_c | rh | probe_c | watts | on | soil_moisture
  target_type text NULL, target_id uuid NULL    -- area|system|vessel|plant|equipment; both null = not placed
  scale real NOT NULL DEFAULT 1, "offset" real NOT NULL DEFAULT 0
  alert_min real NULL, alert_max real NULL      -- only air_c, rh, probe_c, watts
  last_value real NULL, last_at timestamptz NULL
  created_at
  UNIQUE (device_id, path, metric)
  CHECK metric/target pairing (below); CHECK target_type and target_id both or neither

ext_sample (time timestamptz, mapping_id uuid, target_type text, target_id uuid, metric text, value real)
  hypertable by time (1 day); compressed after 7 days; kept 30 days
  PRIMARY KEY (mapping_id, time)           -- one value per mapping and time
  index (target_type, target_id, metric, time DESC)
ext_sample_5m, ext_sample_1h (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n)
  5m kept a year, 1h forever (as sample_5m / sample_1h)

alert: scope_type CHECK adds 'external' (scope_id = the mapping id); kind stays 'out_of_range'.
```

- **Metric and target pairing** (`EXT_METRICS` in `packages/shared`): `lux`, `air_c`, `rh` on an area, system,
  vessel or plant; `probe_c`, `watts`, `on` on equipment (not a `tool`). Ranges after scale and offset: lux 0–200,000;
  air −40–80 °C; rh 0–100 %; probe −10–60 °C (as hand probe readings); watts 0–20,000; on is 0 or 1.
- **The target is denormalised into each sample.** Moving a sensor from one area to another keeps the old values
  with the old area; a series is read by target, never by mapping. Deleting a target deletes its samples in the same
  transaction (as `env_reading`) and leaves its mappings **not placed** (target null, nothing stored until the
  grower picks a new one); the delete question counts them with the other readings.
- **Deleting a device or mapping keeps its samples** (they are the target's history, like a removed node's).
- No foreign key on `target_id` (as `env_reading` and `photo`).
- `extras.nodes` reads as on while an external device exists (as with nodes), so it can't be hidden with data in it.

## Ingest

`server/src/external/` (new module). Nothing in it is imported by `safety/`, `nodes/` or the rules engine; the guard
test holds that (below).

1. **Connection.** At start, when `MQTT_URL` is set, `ExternalIngest` connects as `rhizel-server` with client id
   `rhizel-server-ext`, clean session, reconnecting. On every connect it subscribes, at QoS 0, to the topic of every
   enabled device (exact topics only, batched 50 per SUBSCRIBE). Adding, changing, enabling or disabling a device
   subscribes or unsubscribes at once. The server role gets `subscribePattern #` once (`ensureBrokerRoles`,
   idempotent); `#` never matches `$`-topics, and the server already holds the broker's admin login.
2. **Filter.** A message is handled only if its topic is in the in-memory `topic → device` map. A topic under
   `rhizel/` is dropped here too (belt and braces: the map can't hold one).
3. **Limits, before any parsing.** Payload over **16 KiB**: dropped, counted (`bad_count`, `last_error` "Message too
   big"). Per device a token bucket of **burst 20, 5 per second**; past it messages are dropped and counted, logged at
   most once a minute. All external topics together: **200 messages per second**; past it the newest are dropped.
   One handling queue, at most 1,000 waiting (as `NodeQueues`).
4. **Retained messages** (the broker's replay on subscribe) update `last_payload` for the test view only. They are not
   stored as values and don't make a device fresh: a retained message can be a week old and carries no time.
5. **Parse.** `JSON.parse` (16 KiB, bounded). If it fails, the payload is plain text, usable only by a reading whose
   path is empty (Home Assistant `mqtt_statestream` sends `21.5` or `on`).
6. **Path.** Each reading's path is parsed once, when saved, into segments: `.key`, `["key"]` (any characters but
   `"` and `\`, for Shelly's `switch:0`) or `[n]` (0–999). At most 10 segments, 200 characters. Evaluation walks own
   properties only (`Object.hasOwn`), so `__proto__` or `constructor` give "no value". No wildcards, filters,
   recursion, scripts or regular expressions.
7. **Value.**
   - Numeric metrics: a JSON number, or a string matching `^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$`. Booleans,
     objects, arrays, `NaN`, `Infinity` refused. Then `value = raw × scale + offset`, then the metric's range; out of
     range is refused ("512,000 lx is more than 200,000").
   - `on`: `true`/`false`, or a string or number whose text (trimmed, lower case) is in the device's `on_words` or
     `off_words` (by default on, true, 1, open and off, false, 0, closed, in any case). Stored as 1 or 0. Anything else is refused.
   - A refused value or a missing path counts on the device (`bad_count`, `last_error` with the reading's name),
     written at most once a minute; the device keeps its other readings.
8. **Time.** Every value takes the server's receive time (`clockNow()`): external payloads have no agreed time field.
9. **Throttle.** Per mapping, a numeric value is stored at most once every **10 s** (a value arriving inside the
   window replaces the held one, which is written when the window closes); an `on` value is stored on every
   change and at most once a second otherwise. That bounds a mapping to 8,640 rows a day.
10. **Write.** `ExtSampleWriter` batches like `SampleWriter` (1 s or 500 rows, bounded at 50,000, dropped and counted
    past that), and in the same transaction updates `ext_mapping.last_value/last_at` and `ext_device.last_at`
    (throttled to once every 10 s per row). A mapping that is not placed or whose device is disabled stores nothing.
11. **After the write** the bus gets `{ type: "ext_value", mapping_id, target, metric, value, at }`, a different event
    type from node `sample`s. Two listeners only: the external range check (below) and the live stream to open apps
    (at most once a second per mapping).
12. **Rollups.** The 5-minute job rolls `ext_sample` up into `ext_sample_5m` and `ext_sample_1h` beside node samples
    (`rollUp` grows a second pair of statements).

## Never a safety input (the guard)

- **Structure.** Separate tables (`ext_*`), a separate bus event (`ext_value`), and a metric list with no safety
  class: there is no `leak`, `water_level`, `flow`, `ph`, `ec` or water temperature to map an external value to. A
  mapping's target is never a node, entity, reservoir or rack.
- **Readers.** Readers of external values are `external/`, `env/` (the latest value and series for a target),
  `costs/` (metered energy), `gear/` (the equipment page's plug line) and the MCP read tools. The rules engine, node
  health, `safety/`, `nodes/` (config, `rack_peers`, the future `interlock_peers`) and `ingest/` never read them.
- **Test (`external-isolation.test.ts`):** walks the import graph from every file under `server/src/safety/`,
  `server/src/nodes/` and `server/src/rules/` (engine, health, alerts' safety parts) and `server/src/ingest/`, and
  fails if any of them reaches a file under `server/src/external/` or names `extSample`, `extMapping` or `extDevice`
  from the schema. Plus behaviour tests: a mapped value that would be a leak or level reading on a node changes
  nothing in `GET /api/safety`, node health or bindings; an external mapping can't target a reservoir, rack, node or
  entity (400); the `rhizel/` refusal (below).
- **06 says it once:** WS-DET-10, "Readings from external devices are never a safety input" (no leak or level probe,
  no WS-DET-06 run verification, no interlock, cap, binding, bus, safety alert, maintenance mode or WS-VER check).

## Topics: what may be mapped

A device topic is valid when it is 1–200 bytes of UTF-8, has no `+`, `#` or NUL, doesn't start with `$` or `/`, and
its first level is not `rhizel` in any letter case (`rhizel`, `Rhizel/…`). A refused topic gets "Topics under
rhizel/ belong to Rhizel's own nodes; pick the device's own topic." The same check runs on every write path (API,
MCP, restore) and once more in ingest.

## Broker logins for external devices

- **Made in the app only** (Settings › External devices › Broker logins), like assistant keys: logins are secrets,
  so no MCP tool makes, lists or deletes them.
- **Username** `ext-<slug of the name>` (`ext-zigbee2mqtt`, `ext-grow-plug`), unique, with `-2`, `-3` on a clash;
  it can never look like a node id (`rz-…`) or the server (`rhizel-…`).
- **Password**: 24 characters from the node alphabet (about 118 bits), made by the server, **shown once** in a dialog
  with Copy; Rhizel stores no copy (the broker keeps a salted hash). **New password** replaces it and shows the new
  one once. Lost = make a new one.
- **Prefixes**: 1–4, each like a topic (rules above) plus no `%` (the broker substitutes `%u`/`%c` in ACL patterns),
  at most 100 bytes, first level not `rhizel`. Tasmota's default needs three (`tele/grow-plug`, `stat/grow-plug`,
  `cmnd/grow-plug`); Zigbee2MQTT and a Home Assistant bridge need one (`zigbee2mqtt`, `homeassistant`).
- **Broker side**: one role per login, `rhizel-ext-<id>`, with `publishClientSend` and `subscribePattern` on
  `<prefix>/#` for each prefix, and nothing else. Dynamic security denies publishing and subscribing by default, so
  the login can't write or read under `rhizel/`, `$CONTROL` or another login's prefix. Textname `Rhizel external
  login <instance>` marks it as this instance's.
- **Reconcile** (at start and hourly, beside node logins): each `ext_login` gets its role's ACLs set to exactly its
  prefixes; a missing client is flagged "Needs a new password" (after a restore onto a new broker, or a lost broker
  volume); a broker client with this instance's textname and no row is deleted. A client marked with **another**
  instance's textname is flagged `held_elsewhere` (a restore onto a new Rhizel sharing the old broker): a new
  password for it answers 409 `held_elsewhere` unless the request says `take_over: true`; then the client gets this
  instance's textname and role (the other instance's role is taken off it, never deleted). A broker login Rhizel
  didn't make is never touched.
- **Deleting** a login deletes its role and client (the broker drops its connection). Devices stay; they go quiet.
- The page shows the broker address nodes use (`NODE_MQTT_HOST:NODE_MQTT_PORT`), and in a fold, a short setup note
  for Zigbee2MQTT (`mqtt.user` / `mqtt.password`), Tasmota (MQTT user, password, topic), Shelly (MQTT settings) and a
  bridge from another broker (a Mosquitto `connection` block with `topic homeassistant/# out`); generic, no hosts.
- **Network.** The broker stays where it is: reachable from the nodes' network segment and the server, never from
  the main LAN (04 §8). A publisher reaches it there (Zigbee2MQTT or a plug on that segment), or through a bridge from
  a broker that is on it. MQ opens nothing new.
- Devices don't need a login of their own: a device's topic may sit under any login's prefix. If it sits under none,
  the device sheet says so in a muted line ("No login here can publish this topic yet").

## Staleness

- A **reading** is fresh while its `last_at` is within its device's `stale_after_s` (default **2 h**, 5 min – 7 days);
  a **device** is fresh while its `last_at` is. Zigbee sensors that only report on change can be quiet for an hour, so
  the default is generous and the grower can tighten it. "Never heard" until the first live message.
- **Where it shows:** the devices list (a green dot and "2 min ago"; amber "Quiet for 3 h"; dashed "Never heard";
  grey "Off"); the value chips and the plug line (value muted, "3 h ago"); `stale: true` in every MCP read.
- **What it does:** nothing else. No alert, no notification, no Safety entry, no Today line, no `stale_entity`, no
  digest line. A stale lux is shown with its time and no verdict (as a hand reading older than 30 days).
- Limits are checked only on fresh, live values. An open warning stays open while its device is quiet ("source
  quiet since 14:02" in the alert's line) and closes on the next value back inside; disabling, deleting or unplacing
  the reading closes it.

## Limits ("tell me when it's outside")

- Optional `alert_min` / `alert_max` on `air_c`, `rh`, `probe_c` and `watts` readings. **Not** on lux (it is 0 every
  night) or on/off.
- Checked by `external/limits.ts` on each `ext_value`: the M5a rules (out for 10 min, 30 min for humidity; back
  inside by 5 % of the range's width, or 5 % of the limit's value with one limit) through the shared `Clocks` and
  `syncAlert`, scope `external`, kind `out_of_range`, **warning only, never critical** (Warnings category; quiet hours
  and the once-a-day dedup as today). Not the rules engine: that one also evaluates safety and must not take external
  input.
- The sheet pre-fills limits from what Rhizel already knows when there is something (a system's own air or humidity
  targets; a heater's set point ± 3 °C), never silently: the fields are empty until the grower taps "Use 18–28 °C".

## Energy from a plug

- Equipment with a placed `watts` reading may use `power = metered` (the reserved value; the sheet offers **Counted
  by its plug**). Switching starts a new period, as any power change does.
- `energyFor` for a metered day: from `ext_sample_5m` (`ext_sample_1h` past a year), each bucket's average held
  until the next bucket for at most the device's `stale_after_s`; kWh = Σ watts × held hours ÷ 1000 over the in-use
  day in the Settings time zone. If the held time covers **under half** the day, the day falls back to the estimate
  (`used_watts ?? watts` × `hours_per_day`) and is marked estimated; with no watts either, the day has no energy (as
  today). Derived on read, never stored (as Costs).
- Equipment page, This month: "18.4 kWh · counted by its plug" or "… · 2 of 30 days estimated".
- A plug the rack node controls (M3, `equipment.plug_entity`) gets its watts through the rack node: mapping an
  external `watts` or `on` reading to such equipment is refused once that column exists (M3 adds the check).

## Test before saving

`POST /api/external/peek { topic, wait_s? (1–30, default 10) }`:
- Topic validated as above. If the topic is already subscribed, its newest message (retained or live) comes back at
  once. Otherwise the external connection subscribes to it for at most `wait_s`, answers with the retained message if
  the broker replays one, else the first live one, then unsubscribes. At most 3 peeks at once (429 past that).
- Answer: `{ topic, received_at, retained, size, text (first 2 KiB), json: boolean, values: [{ path, value }] }`,
  where `values` lists up to 100 numeric, boolean and short string leaves (depth ≤ 6) as ready-made paths: the
  grower taps "illuminance 1204" instead of typing a path. Keys whose names suggest a metric get it pre-picked
  (`illuminance`/`illuminance_lux`/`lux` → lux, `temperature` → air °C, `humidity` → humidity, `power`/`apower` →
  watts, `state`/`output`/`POWER` → on/off).
- `POST /api/external/preview { topic | payload, path, metric, scale, offset, on_words?, off_words? }` evaluates one
  reading against the newest message (or a given payload) and answers `{ raw, value, unit, error }` ("No value at
  ENERGY.Power"; "'—' isn't a number"). The sheet calls it as the grower edits, so "Shows as 1,204 lx" is live.
- Rendered as text only (React escapes it); never as HTML.

## Screens (mockups decide the look; the style guide wins)

**Settings › External devices** (`/settings/devices`; phone list page, PC settings column). Page head: "External
devices", button **Add device**. Section **Devices**: one card, a row per device: name; sub-line its readings and
where ("Light, temperature, humidity · Windowsill"); right side status dot + "2 min ago" / "Quiet for 3 h" /
"Never heard" / "Off". A device with errors adds a muted "3 messages it couldn't read". Section **Broker logins**:
a row per login (name, `ext-zigbee2mqtt`, its prefixes as `zigbee2mqtt/#`, "Needs a new password" in warning when
flagged); **Add login**. A plain footnote: "Readings from external devices show and chart like node values. They
never count for water safety." Without a broker the page says how to turn it on (deploy README link).

**Device sheet** (phone bottom sheet, full height; PC side sheet 560 px): Name, Topic, **Listen** → a "Last message"
block (received time, retained or live, the payload as monospace text, cut) and **Pick a value**: the leaf list with
values; tapping one adds a reading. **Readings**: a row per reading ("illuminance → Light on Windowsill · 1,204 lx");
tapping opens the reading sheet. A fold **More**: Quiet after (2 h), On/off words, On (switch). Save; Delete (asks
once, says the readings stay on their places).

**Reading sheet**: What it is (Light, Air temperature, Humidity, Heater probe, Watts, On/off; pre-picked from the
key), Where (a place picker: rooms › areas, systems, vessels, plants; or equipment for probe, watts and on/off),
"Shows as" live preview, a fold **Adjust** (Multiply by, Add), a fold **Tell me when it's outside** (From, To; only
where limits apply). Remove reading.

**Login made** (dialog, phone full sheet): "Login made"; User `ext-zigbee2mqtt`; Password (monospace, Copy);
Broker `host:port`; warning-tone line "This password is shown once. Rhizel doesn't keep it."; a line "It can write
and read under zigbee2mqtt/ only, never under rhizel/."; a fold with setup notes. Done.

**Area header, system and vessel pages**: up to three small chips after the area's name (light, temperature,
humidity) with a small antenna glyph; stale chips muted with their age. Tapping opens a chart sheet (24 h, 7 d, 30 d,
the same chart as node values; hand lux readings as dots on the same chart) with "From Windowsill sensor · Quiet
after 2 h" and a link to the device.

**Equipment page**: Now gets a **Plug** row ("41 W · On", "1 min ago · Grow light plug"); a watts chart in
Readings; This month says how energy is counted. Edit sheet, Power: Fixed estimate / Counted by its plug / None.

**Plant page**: the light line unchanged in shape; its source says "from Windowsill sensor" when the newest lux is a
device's.

## API

- `GET /api/external` → `{ broker: { configured, connected, host, port }, devices: DeviceView[], logins: LoginView[] }`.
- `POST /api/external/devices`, `PATCH /api/external/devices/:id`, `DELETE /api/external/devices/:id`. A device
  carries `readings` (the whole list: an entry with `id` updates, without adds, a missing one is removed).
  `DeviceView`: id, name, aliases, topic, enabled, stale_after_s, on/off words, status (`fresh|stale|never|off`),
  last_at, bad_count, last_error, `under_login` (bool), readings with target name, last value and freshness.
- `POST /api/external/peek`, `POST /api/external/preview` (above).
- `POST /api/external/logins` → `{ login, password }`; `PATCH /api/external/logins/:id` (name, prefixes);
  `POST /api/external/logins/:id/password` → `{ password }`; `DELETE /api/external/logins/:id`. Session only (an
  assistant key gets 403, like keys).
- `GET /api/env-series?target_type&target_id&metric&range` (new; `GET /api/env-readings` stays the hand list) → hand points and device points (raw ≤ 24 h, 5 min ≤ 30 d,
  hourly beyond), each marked `source: hand|device`. `latestEnv` / `latestEnvMany` / `latestLuxFor` return the newest
  of hand readings and fresh-or-stale device values, with `source` and `stale`.
- `GET /api/health` adds `external: "connected" | "down" | "off"`.
- Activity: `external_device.create|update|delete` and `external_login.create|update|password|delete`; values are
  not recorded (as node samples). The activity coverage test grows with them.
- Live: `GET /api/events` gains `ext_value` (throttled to 1/s per reading) and `external_device` (status changes).

## Soil moisture from a device

`soil_moisture` (0–100 %, no limits, no calibration) is read on a soil pot, or on a plant potted in one (it counts
for that pot); any other target is refused. A **fresh** value decides the pot's watering as a pot node's probe does:
under the lead plant's dry level it opens the pot's Water task, due today, under the Sensor check actor (the reason
says `via: "device"` and the device's name); back above the dry level plus the recovery margin it closes it. While
fresh, the pot counts as watched, so the interval Water task stays hidden, and `care` shows the watch with
`source: "device"`. A **stale** or switched-off device decides nothing: the interval runs again and no task opens.
A pot node that is watching the pot wins over a device. The lead plant shows its `dry_level` (no learned suggestion).
Every plant in the pot shows the device's value on its Soil moisture card (`soil_moisture` with `source: "device"`
and the device's name; no calibration line, no Calibrate link): a stale value is shown as an older reading (how long
ago, "Quiet", watering on the schedule), never as a fresh one. The pot's probe is shown instead while it watches the
pot, or while there is no fresh device value.

It is care only: never an interlock, cap, leak or level check, node health or anything in 06 (WS-DET-10). Care reads
it through a neutral hook (`env/soilHooks.ts`) that the external code fills in, so the import-graph test still holds:
nothing under `safety/`, `nodes/`, `ingest/` or the rules engine reaches `external/` or the device tables.

## Topic browser

`POST /api/external/browse` `{login_id | prefix, wait_s}` (1–30 s, default 10) listens under a login's prefixes, or
one prefix, on a short-lived connection of its own (so its wide subscription never reaches the device ingest) and
lists each topic heard: its newest message's time, whether retained, size, values (at most 30; none over 16 KiB or
not JSON) and the device already reading it. Bounded and in memory only: one browse at a time (429), at most 200
topics per prefix (`truncated`). It stores and creates nothing. The prefix follows a login's rules (never `rhizel`,
`$…`, a wildcard, `%` or a trailing `/`), and topics a device may not read are never listed.

In the device sheet, **Browse topics** under the Topic field opens it as a second sheet: "Listen under" chips, one
per broker login (the one whose prefixes hold the typed topic first) and **Another prefix** (a prefix field, checked
as you type; the only choice without logins), then **Listen for 10 seconds**. The topics heard are rows (the topic in
monospace, up to three values and how long ago); a topic another device reads shows "Read by <device>" and can't be
picked (a topic belongs to one device). Picking one fills the Topic and puts its values under **Pick a value**, with
a note that these are the values heard while browsing; Listen shows the whole message. Plain states for nothing
heard, more topics than listed (a narrower prefix), another browse running (429), no broker (503) and a login that
is gone (404). Rows and chips are 44 px tall on a phone.

## MCP (same milestone)

New (six):
- `list_external_devices` — devices with readings, targets, latest values, `stale`, errors. Read-only.
- `test_external_topic` — `topic`, optional `path`, `metric`, `scale`, `offset`: the newest message (waits up to 10 s)
  and, with a path, the value it gives. Read-only. Same topic rules.
- `browse_external_topics` — `prefix`, optional `wait_s`: the topics heard under it (the topic browser). Read-only.
  Takes a prefix only: logins stay app-only.
- `add_external_device` — name, topic, aliases, stale_after_min, readings `[{ path, metric, target_type, target_id,
  scale, offset, alert_min, alert_max }]`.
- `update_external_device` — any of the above, `enabled`; readings as a whole list (ids keep). Removing readings
  asks in an elicitation form ("their past values stay on Windowsill").
- `delete_external_device` — elicitation form, refused without one.

Changed: `get_series` takes the new metrics with `target_type + target_id` and returns device points marked
`source: "device"`; `get_plant` light and `list_places` areas carry `source`/`stale`; `list_equipment` adds
`plug: { watts, on, time, stale } | null`; `update_equipment` accepts `power: "metered"` when a watts reading is
mapped; `list_alerts` includes external warnings; `find` matches device names and aliases (kind `device`).
Never: broker logins (app-only, like keys); anything that switches a device.

## Export, backup, restore

- `EXPORT_TABLES` after `env_readings`: `ext_logins` (id, name, username, prefixes, dates; never a password),
  `ext_devices`, `ext_mappings`, `ext_samples` (the last 30 days, JSON only) and `ext_samples_hourly` (JSON only),
  mirroring `samples` and `samples_hourly`. `backup/data.ts` follows (it spreads the export list).
- Restore: devices and mappings come back as they were and subscribe on the next connect; topics are validated again
  (a hand-edited backup with a `rhizel/` topic is refused with the restore's normal error). Logins come back without
  a broker client, so reconcile flags them "Needs a new password"; the grower makes one and re-enters it on the
  device. An older backup restores with no external rows.
- Tests: a restore round trip with a device, two readings, a login and samples; an older backup; the refused topic.

## Failure modes

| What | What happens |
|---|---|
| Broker down or restarting | The external connection reconnects every 2 s; devices go stale on their own; no alert. Node `broker_down` already covers the broker. |
| Server restarts | Freshness comes from `last_at` in the database; values while it was down are lost (as node values without a time). |
| A device floods | Its token bucket drops the excess; the global cap protects the rest; logged once a minute. |
| Malformed or huge message | Counted on the device, shown as "messages it couldn't read" with the last reason. |
| Path no longer matches (firmware update renamed a key) | Counted; the reading goes stale; the device row shows the error. |
| Wrong unit (mW instead of W) | The range check refuses absurd values; Adjust › Multiply by fixes it. |
| A bridge mirrors Rhizel's topics back | Its login can't write under `rhizel/`; the broker refuses it. |
| Database down | The writer buffers up to 50,000 values, then drops the oldest and counts them. |
| A target is deleted | Its samples go with it; the mapping shows "Not placed" and stores nothing until placed again. |
| Restore onto a new broker | Logins flagged "Needs a new password"; devices work once their publishers log in again. |
| Clock jumps (development clock) | Values take `clockNow()`, like everything else. |

## Security review

- **Topic injection / impersonation:** mapping refuses `rhizel/` (any case), `$…`, wildcards and NUL; ingest drops
  `rhizel/` again; external logins have no write ACL outside their prefixes and prefixes can't be `rhizel`, so a
  third party can neither publish as a node nor make Rhizel read its message as a node's.
- **Wildcards:** no `+`/`#` in device topics (a `#` would subscribe the server to every message on the broker) or
  in prefixes (ACL patterns get `/#` appended by the server only); no `%` in prefixes (ACL substitution).
- **Huge payloads:** 64 KiB at the broker, 16 KiB before parsing, 2 KiB kept for display.
- **JSON path DoS / prototype access:** a parsed, bounded path (≤ 10 segments), own properties only, no
  evaluation of user expressions; leaf listing bounded (depth 6, 100 leaves).
- **Regex:** none built from user input; on/off words are compared as plain strings.
- **Rates:** per-device and global caps; peek limited to 3 at once and 30 s.
- **Network:** no new listener or port; the broker's segment rule (04 §8) stands, and external publishers join it or
  bridge into it.
- **Secrets:** passwords made server-side, shown once, never stored, logged, exported or backed up; logins app-only.
- **Display:** payloads only as text; CSV export cells guarded as today.
- **Assistant reach:** an assistant can read topics through `test_external_topic` (not `rhizel/`); it's the grower's
  own broker and the same reach as the app. It can't make logins or switch anything.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Values in their own hypertable `ext_sample` (+ 5 min / 1 h rollups), not `sample` or `env_reading` | The separation is the safety guard; Timescale retention fits the volume; hand readings keep their meaning. |
| D2 | A device = one topic with several readings; logins are a separate list per publisher | Matches Zigbee2MQTT and bridges (one login, many devices) and one sensor sending several values; MQTT can't tell who published, so a device-login tie would be a false promise. |
| D3 | Metrics in this milestone: lux, air °C, humidity, heater probe °C, watts, on/off, and soil moisture on a soil pot | The roadmap's list plus humidity (every climate sensor sends it), and soil moisture so a soil sensor can make "water when dry" due through the MG dry level (care only, never safety). No water level, pH, EC or water °C: those drive water alerts tied to nodes, reservoirs and calibration, and water level is safety-adjacent. Later, by its own design. |
| D4 | Targets: area, system, vessel, plant (lux, air, humidity); equipment (probe, watts, on/off) | The same targets as hand readings (`env_reading`), so `latestEnv`/`envSeries` serve both. Never a node, entity, reservoir or rack. |
| D5 | Exact topics only, no wildcards; JSON path a small own-properties subset | Safety and predictability; Zigbee2MQTT, Tasmota, Shelly, ESPHome and statestream all publish one topic per device or entity. |
| D6 | Retained messages are shown, not stored or counted as fresh | They have no time and can be days old; counting them would hide a dead sensor after every restart. |
| D7 | Server time for every value; store at most one numeric value per 10 s per reading | No common time field across makers; bounds storage to 8,640 rows a day per reading. |
| D8 | A second MQTT connection for external topics | Isolation from node ingest; clean subscription list from the database. |
| D9 | Server role gets `subscribePattern #` once | Simpler and sturdier than an ACL per topic; the server is already the broker admin. |
| D10 | External logins: per publisher, 1–4 prefixes, 24-character password shown once, app-only | Tasmota's default topic layout needs three prefixes; logins are secrets like keys (AGENTS.md: keys stay app-only). |
| D11 | Stale after 2 h by default, 5 min – 7 days per device; stale shows, never alerts | Report-on-change sensors are quiet for long stretches; the roadmap says no safety alert, and a non-safety one would mostly be noise. |
| D12 | Limits per reading, warning only, on air °C, humidity, probe and watts; never lux or on/off | Lux is zero every night; an external device is less trusted than a commissioned node, so it never pages at night as critical. Not the rules engine, which also does safety. |
| D13 | Metered energy from 5-minute averages held up to the stale time; under half a day covered → the estimate | Works for plugs that report on change (a steady lamp sends nothing) as well as periodic ones; one quiet day doesn't zero a cost. Derived on read like all costs. |
| D14 | Samples carry their target; deleting a device keeps them, deleting a target deletes them, re-placing a reading doesn't move history | History belongs to the place it describes (as `env_reading`, and as a removed node's history stays). |
| D15 | Settings › External devices, gated by the broker and the Sensor nodes extra; `extras.nodes` stays on while a device exists | One extra for "things that talk to the broker"; no new extra, no new tab. |
| D16 | Peek and preview endpoints with a tap-to-pick value list | Makes "mapped by hand" bearable without auto-discovery. |
| D17 | MCP: 5 new tools, no login tools, removing readings and deleting a device need an elicitation yes | Standing rule; keys and secrets stay app-only; deletes are confirmed. |
| D18 | `power = metered` becomes selectable only with a placed watts reading | The value was reserved for this; without data it would cost nothing. |

## Tests (server tests use Testcontainers: TimescaleDB and Mosquitto)

- **Topic and path rules:** every refused topic and prefix shape; path parsing and evaluation (dots, quoted keys,
  indices, missing keys, `__proto__`, 11 segments, numbers in strings, booleans for on/off, words).
- **Ingest:** a mapped Zigbee-shaped message lands as a sample with server time; retained ones only update the
  preview; oversize, malformed, out of range and flood are dropped and counted; the 10 s throttle; on/off on change.
- **Guard:** the import-graph test; a value never changes `GET /api/safety`, node health or alerts other than its
  own `external` warning; mapping to a node, entity, reservoir or rack is refused.
- **Logins (real Mosquitto):** a made login can publish and subscribe under its prefix, can't publish or subscribe
  under `rhizel/` or another prefix; a new password works and the old doesn't; delete disconnects; reconcile flags a
  missing client and deletes an orphan of this instance only.
- **Staleness:** fresh → stale by time; never heard; stale raises nothing; limits only on fresh values.
- **Limits:** out for 10 min opens a warning, back inside by the margin closes it; never critical; quiet device keeps
  it open; disable closes it.
- **Energy:** metered days from samples; a steady plug that reports once an hour (held); under half covered falls
  back to the estimate; old periods unchanged; `metered` refused without a watts reading.
- **Read side:** `latestEnv` picks the newest of hand and device; `envSeries` merges with `source`; area chips; plant
  light from a device.
- **MCP:** the five tools; elicitation accepted and declined; tool list snapshot; `get_series` device points.
- **Export, backup, restore:** round trip; older backup; refused topic in a backup.
- **Migration:** on a populated database (`alert` rows keep their checks; nothing else changes).
- **Web:** list states (fresh, quiet, never, off, errors, no broker); device sheet with peek and pick; reading sheet
  with live preview and folds; login made shown once; chips fresh and stale; equipment plug line and Power choice.

## Spec updates (with the build; the roadmap, 03, 04 and 06 lines land with this design)

05 MQ row (designed); 03 a section on external topics and logins; 04 the `external` module, tables and health
field;
06 WS-DET-10: external readings are never a safety input; 07 equipment `power = metered` from a plug reading
(when built); 08 the value chip and the settings page (when built); CHANGELOG "Coming next" (when built).

## Questions for the owner

None block the build; each has a default above.
1. **Care tasks from external readings?** Decided: soil moisture on a soil pot only, in MQ ("Soil moisture from a
   device"); other readings raise warnings only.
2. **Topic browser?** Decided: in MQ, bounded and storing nothing ("Topic browser").
