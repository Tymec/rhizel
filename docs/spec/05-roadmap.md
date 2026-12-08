# Rhizel — Roadmap & Open Questions

## Milestones

Numbered milestones (M0–M10) are the original plan. Milestones added later get letters (MB, MC, …) so the numbers other docs cite stay valid. Rows are in release order. **Release plan:** M5 (all three parts in 0.5.0) → MZ → MG → MQ → MK (the polish pass) → real hardware (M1, M3) is **v0.9.0**; ML, MN and final upkeep and polish lead to **v1.0.0**; MD and M6 come after it. M4 is a physical grow and runs alongside the software whenever the grower is ready.

| M | Goal | Done when |
|---|---|---|
| M0 ✓ | Repo scaffold | Done 2026-11-21: pnpm workspace, CI and `packages/shared`. |
| **MA ✓** | **App v1: plant manager** | Released in 0.1.0 (2026-11-24). Rooms, racks, systems, plants, propagation, species, care tasks, Today, notifications. [Design](../design/2026-11-20-plant-app-v1-design.md) |
| **MB ✓** | **Assistant (MCP) + activity log** | Released in 0.1.0 (2026-11-24). Assistant keys, the MCP endpoint and an add-only activity log of every change. [Design](../design/2026-11-24-assistant-activity-design.md) |
| **MJ ✓** | **Versioning, update notice & changelog** | Released in 0.1.0 (2026-11-24). Version and changelog in the app, an opt-in update check. [Design](../design/2026-11-24-versioning-design.md) |
| **MI ✓** | **Backup & restore in the app** | Released in 0.2.0 (2026-11-26). Nightly backups, restore into an empty instance. [Design](../design/2026-11-25-backup-restore-design.md) |
| **MC ✓** | **Offline queue** | Released in 0.2.0 (2026-11-26). Logs, readings, tasks and photos work offline and sync without duplicates. [Design](../design/2026-11-25-offline-queue-design.md) |
| **MH ✓** | **Seed stash** | Released in 0.2.0 (2026-11-26). Seed packets in Propagate › Seeds; batches sow from a packet. [Design](../design/2026-11-25-seed-stash-design.md) |
| M2 ✓ | Protocol end to end | Released in 0.2.0 (2026-11-26) with simulated nodes; a real unit publishing waits for the M1 hardware. `packages/protocol`, Mosquitto with a login per node, pairing, attach to a system. [Design](../design/2026-11-25-protocol-design.md) |
| **✓** | **Wishlist** | Released in 0.2.0 (2026-11-26). Plants and seeds you'd like to get, turned into a packet or a plant. [Design](../design/2026-11-26-wishlist-design.md) |
| **✓** | **Developer feedback** | Released in 0.2.0 (2026-11-26). Capture the screen, mark the problem, read and close it over MCP. [Design](../design/2026-11-26-feedback-design.md) |
| **Gear ✓** | **Equipment, shelf & usage** | Released in 0.3.0 (2026-11-27). Equipment per room, a Shelf tab in Spaces, "What you used" on logs. HOCl is logged as a sanitiser use; a dedicated kind and the doser come with M9. [Design](../design/2026-11-26-gear-design.md) |
| **MF ✓** | **Costs** | Released in 0.3.0 (2026-11-27). Purchases and splits, prices, electricity, harvest value, the Costs page. [Design](../design/2026-11-26-costs-design.md) |
| **✓** | **UI/UX polish** | Released in 0.4.0 (2026-11-27). Colour schemes, the phone + button, Spaces and Owned, the [UI style guide](08-ui-style-guide.md). |
| **✓** | **Photos through the assistant** | Released in 0.4.1 (2026-11-29). `add_photo` over MCP: a one-time upload link the assistant sends the file to, so the photo never goes through the chat. [Design](../design/2026-11-29-assistant-photos-design.md) |
| **M5 ✓** | **Nodes in the app** | Released in 0.4.2 (M5a) and 0.5.0 (2026-12-04, M5b and M5c), with simulated nodes. In three parts. **M5a (released in 0.4.2, [design](../design/2026-11-28-m5a-sensors-design.md)):** charts of every node value, targets per system, alerts with notification categories, sensor-triggered care tasks, live updates. **M5b (released in 0.5.0, [design](../design/2026-12-02-m5b-nodes-design.md)):** the adoption wizard with per-entity bindings, the calibration wizard, status lights and their quiet hours. **M5c (released in 0.5.0, [design](../design/2026-12-02-m5c-safety-design.md)):** the Safety page, rack bus monitoring & disagreement detection, timed maintenance mode, leak-class 5-minute repeat alerts, guided monthly probe testing (`WS-VER-02`), simulated rack & bus-member nodes, and read-only assistant safety tools. **Status light on every node**, for anyone who doesn't use the app: one colour per state, set and tested in the app. **Quiet hours** for the status lights (on/off and a time window in Settings, with a per-node override) keep them off at night. Critical safety states (leak, bus trip, `SAFE_HOLD`) always show and ignore quiet hours, like critical alerts (04 §4). No button turns the light off: the node's existing button keeps its job (ack, maintenance). **Battery nodes** (pot node, MG) can't keep a light on: theirs blinks briefly every 5 s from the sleeping chip until the state is addressed (FW-PWR-03). (Plants, care tasks and the care log exist since MA; HOCl is logged as a sanitiser use since Gear.) |
| **MZ** | **Spaces & gear data** | **Zones:** a room can have optional named zones (windowsill, floor, grow shelf, a rack tier) that hold systems, vessels and plants; they are a grouping on the room page, not a navigation level, and each belongs to one room. A zone can carry a position and size for the 3D view (M6). **Equipment scope:** a device serves a room, a zone, or a hand-picked list of plants, vessels and systems, and reaches everything in it, so a lamp or fan is set once. A plant's page shows what affects it (lamp, fan, heat mat, with their levels). **Gear as data:** state fields instead of notes: light dim level and schedule, fan level, heat-mat setpoint and probe temperature, with measured watts overriding the estimate in energy costs. **Light readings:** lux per zone or plant, entered by hand or later by a sensor node, compared with the species' target range with a rough daily light total. Ships with its MCP tools. Gear heat-mat display, aliases for zones and photos on vessels and equipment may ride along from MK. | Zones can be created, filled and moved between; one lamp set on a zone reaches all its plants; a dim level changes the energy cost; a lux reading shows against the plant's range; export, backup and restore carry the new tables. |
| **MG** | **Pot node** ([hardware](01-hardware.md#2a-pot-node--one-per-pot-battery)) | The **core board** (01 §1a) as a battery node on one passive pot, so plants in different rooms each get their own. Presets: **soil** (capacitive moisture, calibrated per probe: a dry and a wet reading map to 0–100 %), **hydroculture** (the pot's float indicator read at MIN), **Kratky** (roots-dry float + water temperature) and **water culture** (top-up float + water temperature); every preset also has the built-in temperature/RH and light (lux) and the battery level. Readings make the care tasks due: soil watering goes from "every N days" to "water when it is dry", a hydroculture refill is due a set number of days after MIN, a Kratky refill when the roots-dry float drops. Reports every 3 h by default (1 min – 24 h, set in the app, applied at the next wake), with `node_offline` scaled to the interval and a `battery_low` alert at 20 %. Status light as on every node (M5, the battery version), with pot states such as blue = needs water and amber = too much light (red stays for safety states). A **"just watered" button** on the case logs a watering (or refill) for that plant and completes its due task, so the plant can be cared for without the app. Moves no water, so the system keeps its water-risk level. Needs M2 and M5. |
| **MQ** | **External devices in (MQTT)** | Use other makers' devices without writing a driver for each: Rhizel subscribes to topics on its own broker and maps a topic and JSON path to a metric on a zone, plant or piece of equipment (lux, temperature, watts, on/off). Works with anything that publishes to MQTT or through a bridge such as Zigbee2MQTT, Tasmota, Shelly or ESPHome; Home Assistant users can republish entities with `mqtt_statestream`. **Read first:** readings land as normal Rhizel readings, shown and charted like node data. Control (switching a plug) comes later through the same rules as other write actions. Mapped by hand, no auto-discovery at first. **Safety never depends on an external device or bridge.** No new dependency for people without Home Assistant. The Home Assistant bridge in MD is the other direction (Rhizel as an integration in HA). Needs MZ and M2. Ships with its MCP tools. | A topic mapped to a zone's lux shows as a reading and chart; a plug's watts can feed the energy cost; an unmapped or silent source raises no safety alert but shows as stale; export, backup and restore carry the mappings. |
| **MK** | **Polish pass** | The smaller items before v0.9.0: setup steps for browsers that install the app as their own package (push permission), logging a health score in the app, the Propagate › Vessels layout, equipment badges (a sun for lights, a flame for heat, wind for an air pump; on cards and headers), CSV export hardening, a per-place Costs filter and a lifetime-costs cache, flaky tests and small tech debt. |
| M1 | Unit node bench | DS18B20, pH (divider) and EC (time-multiplexed) read correctly. **pH stays stable with the EC probe and DS18B20 in the same water and the EC board switched off** (if not: galvanic isolation, 01 §2). XKC-Y25 verified **through the walls of every phase-1 container type**. Calibration persists. |
| M3 | Rack node + **safety bus** | Leak probes with open-circuit detection, floor sentinel, buzzer, bus master + a dummy member with a 12 V pump on a MOSFET. **Bus trip < 100 ms proven, and cable-pull = trip. Trip proven with the end-of-chain node and a worst-case trip part** (pinout §4). Master reboot = short `BUS_LOST`, no latch (WS-BUS-05). Maintenance mode (WS-MNT-*). Smart-plug proxy for light/pump, RTC light schedule, RJ11 dimming verified. **Light check:** a lux sensor (e.g. BH1750) at canopy height confirms each light group actually turned on (and gives a rough DLI). Fans and other plug loads use the same smart-plug control. |
| | **v0.9.0** | M5, MG, MK, M1 and M3 done: real ESP32 nodes and the wired safety bus work. |
| **ML** | **Look & language** | Its own identity (a mark, plant photos up front, fewer identical cards), Appearance & region settings (accent, text size, density, date and number formats, units), a second UI language, and the React 19 upgrade. After v0.9.0. |
| **MN** | **Photos & grows** | A gallery of every plant photo, comparing two grows side by side, and short care guides attached to a species, plant or device that assistants can read and give tips from. After v0.9.0. |
| | **v1.0.0** | Final upkeep and polish on top of 0.9.0. |
| **MD** | **API + plugins + Home Assistant** | A stable, documented REST API reachable with keys that have the `api` scope. **Plugins:** separate services (their own containers) that register with the app on start using a `plugin`-scope key (name, icon, address); a **Plugins** section in the app lists them and opens one with a short-lived one-time pass, so there's no second login. Plugins read and write through the API, so the main app stays light. Showing a plugin as a tab inside the app (embedded) is a later step; plugins that change the app itself are out. **Home Assistant bridge**, read-only first, through HA MQTT discovery. After v1.0.0. |
| M6 | 3D view (the first plugin) | Built as a plugin on MD: procedural rack + system templates, live bindings, click-to-inspect. **Safety never depends on a plugin:** leaks, maintenance mode and alerts stay in the main app (Safety page, dashboard). After v1.0.0. |
| M4 | Phase-1 grow goes live (**manual**) | **Not blocked by M1–M3**, under the interim rule **WS-DET-09** (06 §3): floor alarm only, plus a tray-dry check every 2 days. Phase 1 has no water movers, so the bus protects nothing yet. Needed: T1 trays, the WS-DET-08 battery floor alarm, light frame up with safety cords, WS-VER-01 48 h paper-towel tests passed for every phase-1 container. Plants go in, care is by hand (grow guides). Leak probes and the rack node are retrofitted as soon as M3 is done, and WS-DET-01/02 and WS-ALR-01 apply from then on. |
| **ME** | **Auto top-off** | A fill-only mini exchanger: one clean tank → one reservoir, through the safety bus and interlocks. The smallest thing that moves water, so the safety bus is proven with real water before any circulating system. Needs M3 and M5. |
| M7 | Circulating systems | Grow tower (then NFT, RDWC): **T2 containment built first** (WS-CON-03); the pumped system types become creatable in the app, circulator profile, flow verification, night-off schedules, `lg_tower` vertical light bars, templates + 3D models. **UPS** (or a battery backup) for circulators and the air pump: a power cut kills NFT roots in minutes. |
| M8 | Continuous volume | Bubbler (or alternative) level → litres. Prerequisite for addons. |
| M9 | Doser addon | Hardware, channel calibration, caps, `simulate` → `confirm` → `auto`, automation policies. Every decision lands in the activity log with its inputs. Follow-up: an **ORP sensor** for measured (not only scheduled) HOCl dosing. |
| M10 | Exchanger addon | Clean/Dirty tanks, fill/drain jobs, volume accounting, `change` hand-off to the doser. |
| Later | — | Ideas not scheduled yet (camera timelapse, propagation-station node, capacitive level sensing through the container wall with the S3 touch pins and copper pads as a 3.3 V alternative to the XKC-Y25, …) |

## Repo layout

```
rhizel/
  .github/              CI (lint, typecheck, test, image publish), Dependabot, PR template
  .claude/skills/       assistant skills for releases and dependency triage
  data/species/         built-in species files (YAML)
  deploy/               docker-compose.yml, mosquitto/, .env.example, backup and node scripts
  docs/spec/            this spec
  docs/design/          design records, one per milestone
  docs/grow/            grow guides (also served to assistants)
  hardware/             pinout and circuit blocks
  packages/shared/      domain Zod schemas shared by server and web
  packages/protocol/    MQTT Zod schemas, topic helpers, JSON Schema, fixtures
  scripts/              release script
  server/               Fastify backend + MCP endpoint
  web/                  React frontend (PWA)
  plugins/3d/           the 3D view plugin (M6, not yet)
  Dockerfile            the app image
  mise.toml             pinned Node + pnpm versions (local and CI)
```

Firmware lives in its own repository (02 §1).

## Resolved

| # | Question | Resolution |
|---|---|---|
| Q1 | Sensor tier | Budget everywhere (D11). The only upgrade is a K=1 EC board on the fruiting reservoirs, because the cheap one can't read past ~2 mS/cm. Plus a handheld pen as the reference. |
| Q2 | Light dimming | Main light = a ~200 W LED with a dimmer and, ideally, a 0–10 V input → 0–10 V from the rack node, verified at M3. If there's no usable input, `lg_main` is plug-only. Fixtures declare `dimming: none \| 0_10v` (01 §3.1). |
| Q3 | Relays vs. smart plugs | Smart plugs with a local API and metering for the 230 V light and air pump (D8). **Model still open** (Shelly or Tasmota; D8 allows a relay only as an enclosed, certified unit, never a bare module). Water pumps are 12 V DC on Rhizel nodes with hardware interlocks and the safety bus (D9, D10), so a leak stops them without depending on Wi-Fi. Night-off schedules run locally. |
| Q4 | Docker host | Any small amd64 or arm64 Docker host (04 §1). |
| Q8 | RCD | A 30 mA RCD is required on the rack's feed: check your fuse box for a 30 mA / ΔI device with a T button, and if there is none, use a 30 mA RCD plug adapter (build template). |
| Q9 | MQTT broker | Mosquitto ships in `deploy/docker-compose.yml`. Reuse an existing broker if you have one. |
| Q10 | Doser channels | 6-channel board, 4 fitted: Part A, Part B, **pH-down (the "X")**, HOCl. Spares for Cal-Mag and pH-up or a 3rd part (D14, 07 §3.1). |
| Q11 | Containment | Shallow tray per single container (T1). Tower and NFT get one tray each, sized by gravity-releasable + in-transit volume (T2). RDWC needs real containment, not sensors only (06 §2.1–2.2). |
| Q12 | Nutrient line | Generic default: a 2-part A/B line, plus Cal-Mag if your water needs it (record yours in the build template). Doser channels 1–4 = A, B, pH-down, HOCl; ch 5 = Cal-Mag when needed. |
| Q14 | Rack and trays | Size the rack from the trays (00 §2): N trays in a row need Σ(tray widths) of shelf, or split them across shelves. Trays are ≥ 5 cm bigger than each container on every side, measured at the tray floor (WS-CON-01). Check this in the build template. |
| Q15 | Notifications | PWA web push built in + Apprise services (Gotify, Discord, …), each choosing what it receives; a heartbeat link as the dead-man switch (D7). ntfy dropped. |
| Q16 | Build order | App first (MA), then nodes and addons (D19). |
| Q17 | Pot node power: USB or battery? | **Battery** (LiPo, 300–500 mAh recommended) with USB-C charging, deep sleep between reports (default every 3 h), and a status light that blinks from the sleeping chip (01 §2a, 02 §2a). |
| Q6 | Root-zone heat → cooling plan or alert only? | **Plan for warm water, don't just alert** (built in M5a). A heated home + the main light will likely keep DWC water at 22–24 °C most of the year, so a 22 °C warning would always be on. Built-in limits: **warn above 24 °C and below 15 °C, Urgent above 26 °C** (10 min out), until the grower sets their own. Mitigation, in order: keep reservoirs out of the light's direct footprint and off warm surfaces, white/foil wrap, regular HOCl (07 §3.1), swap frozen water bottles in heatwaves. Chiller = a future addon. |

## Open questions

| # | Question | Default if undecided |
|---|---|---|
| Q5 | Photoperiod per light group | 16 h by default for every group. Groups can differ (D16). |
| Q7 | Continuous volume sensing method | Bubbler candidate, decided at M8 |
| Q13 | RDWC containment: one big tray (keep the RDWC small) vs. compartmentalized with fail-closed valves (06 §2.2) | Option A, decided when RDWC is designed |
