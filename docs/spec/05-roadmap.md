# Rhizel — Roadmap & Open Questions

## Milestones

| M | Goal | Done when |
|---|---|---|
Numbered milestones (M0–M10) are the original plan. Milestones added later get letters (MB, MC, …) so the numbers other docs cite stay valid. The table runs in **build order**; M4 is a physical grow and runs alongside the software whenever the grower is ready.

| M0 ✓ | Repo scaffold (done 2026-11-21) | pnpm workspace + CI + `packages/shared`. The other directories in the layout below appear with their milestone. CI typechecks and tests the TS packages (firmware envs join at M1). |
| **MA** | **App v1 — plant manager** ([design](../design/2026-11-20-plant-app-v1-design.md)) | Compose stack (Postgres/Timescale + server) behind the reverse proxy over HTTPS. Rooms, racks, systems (incl. soil pots and DWC without a node), plants with timeline/photos/health/harvests, propagation + seed batches, species, care tasks + Today + daily digest via PWA push and Apprise services, manual readings + dose log, heartbeat link. Installable PWA, in daily use for the real plants. |
| **MB ✓** | **Assistant (MCP) + activity log** (done 2026-11-24: MB-1 the activity log, MB-2 keys + MCP) | An add-only **activity log** written in the same transaction as every change: who (you, an assistant with its key's name, an automation with its rule or node, the system), what (action, target, before → after) and, for automations, why (the inputs behind the decision). A filterable page in the app. **Assistant keys** made, named and revoked in Settings › Assistants, each with scopes (`mcp` now; `api`, `plugin` later), hash stored, shown once. A Streamable HTTP **MCP endpoint inside the server** (`/mcp`): tools that read (what's due, find, plants, systems, places) and write (log care, complete/snooze tasks, readings, journal, stage, harvest, create rooms/systems/plants, move plants) through the same service functions as the app; the grow guides and safety spec as resources; guided prompts (new system incl. the leak test, maintenance). A leak test is recorded only after the grower confirms in the chat. Never: anything that moves water, safety acks, deleting, settings, keys. |
| **MJ ✓** | **Versioning, update notice & changelog** (done 2026-11-24, [design](../design/2026-11-24-versioning-design.md); the release check is off by default until the repo is public) | The image bakes in its version (`vX.Y.Z`) and commit SHA and exposes them via `/api/version`. A bundled offline changelog powers a **Changelog** view (reachable from Settings and the desktop sidebar's version footer) and a calm, first-time **"What's new"** sheet after an upgrade (skipped on brand-new installs). An optional, opt-in release check (off by default; cached server-side, quiet when offline or private) shows a subtle dot when a newer version is available. |
| **MI ✓** | **Backup & restore in the app** (done 2026-11-25, [design](../design/2026-11-25-backup-restore-design.md)) | **Restore:** Settings › Data imports a full export (database + photos) into an empty instance and reports what it brought in; a round trip export → fresh instance → import loses nothing, tested against a fresh dev database. **Automatic backups:** a daily backup made by the server itself (time, how many to keep, target folder or volume), with the last result on the Settings page and a notification when one fails. It replaces the cron-only `deploy/backup.sh` as the default, which stays as a fallback. |
| **MC ✓** | **Offline queue** (done 2026-11-25, [design](../design/2026-11-25-offline-queue-design.md)) | The PWA logs readings, care, tasks and photos without a connection and syncs when it's back, without duplicates. |
| **MH ✓** | **Seed stash** (done 2026-11-25, [design](../design/2026-11-25-seed-stash-design.md)) | Your seed packets in the app, as a **Seeds** tab in Propagate: species, cultivar, where from, packed/bought date, how many are left, notes and a photo of the packet. Sowing a batch takes its seeds from a packet (the count goes down); each packet shows its germination rate from the batches sown from it; older packets show first, with a "sow soon" hint from the species' typical seed life. Software only, part of the main app (not a plugin: batches and packets share data). |
| M1 | Unit node bench | DS18B20, pH (divider) and EC (time-multiplexed) read correctly. **pH stays stable with the EC probe and DS18B20 in the same water and the EC board switched off** (if not: galvanic isolation, 01 §2). XKC-Y25 verified **through the walls of every phase-1 container type**. Calibration persists. |
| M2 | Protocol end to end | `packages/protocol` with v1 schemas + fixtures. Mosquitto added to the compose stack. The unit publishes; the server ingests into Timescale and shows the readings on its system in the app. **Simulated nodes:** a developer-mode switch adds a simulated unit node (pH, EC, temperature and level that drift and respond to logged doses), so M2 and M5 can be built and tested before the hardware is ready; later more kinds (rack node, doser, exchanger) and scripted faults (leak, stuck pump, sensor dropout). |
| M3 | Rack node + **safety bus** | Leak probes with open-circuit detection, floor sentinel, buzzer, bus master + a dummy member with a 12 V pump on a MOSFET. **Bus trip < 100 ms proven, and cable-pull = trip. Trip proven with the end-of-chain node and a worst-case trip part** (pinout §4). Master reboot = short `BUS_LOST`, no latch (WS-BUS-05). Maintenance mode (WS-MNT-*). Smart-plug proxy for light/pump, RTC light schedule, RJ11 dimming verified. **Light check:** a lux sensor (e.g. BH1750) at canopy height confirms each light group actually turned on (and gives a rough DLI). Fans and other plug loads use the same smart-plug control. |
| M4 | Phase-1 grow goes live (**manual**) | **Not blocked by M1–M3**, under the interim rule **WS-DET-09** (06 §3): floor alarm only, plus a tray-dry check every 2 days. Phase 1 has no water movers, so the bus protects nothing yet. Needed: T1 trays, the WS-DET-08 battery floor alarm, light frame up with safety cords, WS-VER-01 48 h paper-towel tests passed for every phase-1 container. Plants go in, care is by hand (grow guides). Leak probes and the rack node are retrofitted as soon as M3 is done, and WS-DET-01/02 and WS-ALR-01 apply from then on. |
| **MF** | **Costs** | Money spent per plant, system, room, nutrient bottle, consumable and **seed packet** (price per packet → cost per seed, per batch and per plant grown from it), plus **energy**: each powered piece of equipment counts its kWh from a metered plug, from a fixed estimate (watts × hours on, hours taken from its schedule or set per day), or not at all; price per kWh in Settings. Rolls up to cost per month, per light group, per harvest and per gram, water and nutrient cost per plant, and value grown vs money spent (with an average market price per kg). |
| M5 | Nodes in the app | Adoption + bindings, sensor charts, targets + sensor alerts → notification channels, sensor-triggered care tasks, calibration wizard, safety page + monthly test. **Status light on every node**, for anyone who doesn't use the app: one colour per state, set and tested in the app. **Quiet hours** for the status lights (on/off and a time window in Settings, with a per-node override) keep them off at night. Critical safety states (leak, bus trip, `SAFE_HOLD`) always show and ignore quiet hours, like critical alerts (04 §4). No button turns the light off: the node's existing button keeps its job (ack, maintenance). (Plants, care tasks, the maintenance log and HOCl tracking already exist from MA.) |
| **MG** | **Soil node** | One small node per soil plant, so plants in different rooms each get their own. Sensors: capacitive soil moisture (calibrated per probe: a dry and a wet reading map to 0–100 %), temperature/RH and light (lux). Moisture turns the `soil_pot` watering task from "every N days" into "water when it is dry". Status light as on every node (M5), with soil states such as blue = needs water and amber = too much light (red stays for safety states). A **"just watered" button** on the case logs a watering for that plant and completes its due watering task, so the plant can be cared for without the app. Moves no water, so the pot stays at water-risk `none`. Needs M2 and M5. |
| **MD** | **API + plugins + Home Assistant** | A stable, documented REST API reachable with keys that have the `api` scope. **Plugins:** separate services (their own containers) that register with the app on start using a `plugin`-scope key (name, icon, address); a **Plugins** section in the app lists them and opens one with a short-lived one-time pass, so there's no second login. Plugins read and write through the API, so the main app stays light. Showing a plugin as a tab inside the app (embedded) is a later step; plugins that change the app itself are out. **Home Assistant bridge**, read-only first, through HA MQTT discovery. |
| M6 | 3D view (the first plugin) | Built as a plugin on MD: procedural rack + system templates, live bindings, click-to-inspect. **Safety never depends on a plugin:** leaks, maintenance mode and alerts stay in the main app (Safety page, dashboard). |
| **ME** | **Auto top-off** | A fill-only mini exchanger: one clean tank → one reservoir, through the safety bus and interlocks. The smallest thing that moves water, so the safety bus is proven with real water before any circulating system. Needs M3 and M5. |
| M7 | Circulating systems | Grow tower (then NFT, RDWC): **T2 containment built first** (WS-CON-03); the pumped system types become creatable in the app, circulator profile, flow verification, night-off schedules, `lg_tower` vertical light bars, templates + 3D models. **UPS** (or a battery backup) for circulators and the air pump: a power cut kills NFT roots in minutes. |
| M8 | Continuous volume | Bubbler (or alternative) level → litres. Prerequisite for addons. |
| M9 | Doser addon | Hardware, channel calibration, caps, `simulate` → `confirm` → `auto`, automation policies. Every decision lands in the activity log with its inputs. Follow-up: an **ORP sensor** for measured (not only scheduled) HOCl dosing. |
| M10 | Exchanger addon | Clean/Dirty tanks, fill/drain jobs, volume accounting, `change` hand-off to the doser. |
| Later | — | Ideas not scheduled yet (camera timelapse, propagation-station node, …) |

## Repo layout (proposed)

```
rhizel/
  docs/spec/            this spec
  data/species/         built-in species files (YAML, app v1)
  mise.toml             pinned Node + pnpm versions (local and CI)
  firmware/             PlatformIO (src/core, src/drivers, profiles/, platformio.ini)
  packages/shared/      domain Zod schemas shared by server and web (app v1)
  packages/protocol/    MQTT Zod schemas, topic helpers, JSON Schema, fixtures (M2)
  server/               Fastify backend
  web/                  React frontend (PWA)
  plugins/3d/           the 3D view plugin (M6)
  deploy/               docker-compose.yml, mosquitto/, .env.example
  hardware/             wiring diagrams, safety-bus schematic, BOM, enclosure notes, max-release worksheets
```

## Resolved

| # | Question | Resolution |
|---|---|---|
| Q1 | Sensor tier | Budget everywhere (D11). The only upgrade is a K=1 EC board on the fruiting reservoirs, because the cheap one can't read past ~2 mS/cm. Plus a handheld pen as the reference. |
| Q2 | Light dimming | Main light = a ~200 W LED with a dimmer and, ideally, a 0–10 V input → 0–10 V from the rack node, verified at M3. If there's no usable input, `lg_main` is plug-only. Fixtures declare `dimming: none \| 0_10v` (01 §3.1). |
| Q3 | Relays vs. smart plugs | Smart plugs with a local API and metering for the 230 V light and air pump (D8). **Model still open** (Shelly or Tasmota; D8 allows a relay only as an enclosed, certified unit, never a bare module). Water pumps are 12 V DC on Rhizel nodes with hardware interlocks and the safety bus (D9, D10), so a leak stops them without depending on Wi-Fi. Night-off schedules run locally. |
| Q4 | Docker host | Any small amd64 Docker host (04 §1). |
| Q8 | RCD | A 30 mA RCD is required on the rack's feed: check your fuse box for a 30 mA / ΔI device with a T button, and if there is none, use a 30 mA RCD plug adapter (build template). |
| Q9 | MQTT broker | Mosquitto ships in `deploy/docker-compose.yml`. Reuse an existing broker if you have one. |
| Q10 | Doser channels | 6-channel board, 4 fitted: Part A, Part B, **pH-down (the "X")**, HOCl. Spares for Cal-Mag and pH-up or a 3rd part (D14, 07 §3.1). |
| Q11 | Containment | Shallow tray per single container (T1). Tower and NFT get one tray each, sized by gravity-releasable + in-transit volume (T2). RDWC needs real containment, not sensors only (06 §2.1–2.2). |
| Q12 | Nutrient line | Generic default: a 2-part A/B line, plus Cal-Mag if your water needs it (record yours in the build template). Doser channels 1–4 = A, B, pH-down, HOCl; ch 5 = Cal-Mag when needed. |
| Q14 | Rack and trays | Size the rack from the trays (00 §2): N trays in a row need Σ(tray widths) of shelf, or split them across shelves. Trays are ≥ 5 cm bigger than each container on every side, measured at the tray floor (WS-CON-01). Check this in the build template. |
| Q15 | Notifications | PWA web push built in + Apprise services (Gotify, Discord, …), each choosing what it receives; a heartbeat link as the dead-man switch (D7). ntfy dropped. |
| Q16 | Build order | App first (MA), then nodes and addons (D19). |

## Open questions

| # | Question | Default if undecided |
|---|---|---|
| Q5 | Photoperiod per light group | 16 h by default for every group. Groups can differ (D16). |
| Q6 | Root-zone heat → cooling plan or alert only? | **Plan for warm water, don't just alert.** A heated home + the main light will likely keep DWC water at 22–24 °C most of the year, so a 22 °C warning would always be on. Defaults: **warn 24 °C, critical 26 °C** (with the usual 10 min `min_duration`). Mitigation, in order: keep reservoirs out of the light's direct footprint and off warm surfaces, white/foil wrap, regular HOCl (07 §3.1), swap frozen water bottles in heatwaves. Chiller = a future addon. |
| Q7 | Continuous volume sensing method | Bubbler candidate, decided at M8 |
| Q13 | RDWC containment: one big tray (keep the RDWC small) vs. compartmentalized with fail-closed valves (06 §2.2) | Option A, decided when RDWC is designed |
| Q17 | Soil node power: USB or battery? Battery means deep sleep, which limits how often it reports and how long the status light can stay on. | USB-C, decided when MG starts |
