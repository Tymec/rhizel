# hydro-core — Roadmap & Open Questions

## Milestones

| M | Goal | Done when |
|---|---|---|
| M0 ✓ | Repo scaffold (done 2026-11-21) | pnpm workspace + CI + `packages/shared`. The other directories in the layout below appear with their milestone. CI typechecks and tests the TS packages (firmware envs join at M1). |
| **MA** | **App v1 — plant manager** ([design](../superpowers/specs/2026-11-20-plant-app-v1-design.md)) | Compose stack (Postgres/Timescale + server) behind the reverse proxy over HTTPS. Rooms, racks, systems (incl. soil pots and DWC without a node), plants with timeline/photos/health/harvests, propagation + seed batches, species, care tasks + Today + daily digest via PWA push and Apprise services, manual readings + dose log, heartbeat link. Installable PWA, in daily use for the real plants. |
| M1 | Unit node bench | DS18B20, pH (divider) and EC (time-multiplexed) read correctly. **pH stays stable with the EC probe and DS18B20 in the same water and the EC board switched off** (if not: galvanic isolation, 01 §2). XKC-Y25 verified **through the walls of every phase-1 container type**. Calibration persists. |
| M2 | Protocol end to end | `packages/protocol` with v1 schemas + fixtures. Mosquitto added to the compose stack. The unit publishes; the server ingests into Timescale and shows the readings on its system in the app. |
| M3 | Rack node + **safety bus** | Leak probes with open-circuit detection, floor sentinel, buzzer, bus master + a dummy member with a 12 V pump on a MOSFET. **Bus trip < 100 ms proven, and cable-pull = trip. Trip proven with the end-of-chain node and a worst-case trip part** (pinout §4). Master reboot = short `BUS_LOST`, no latch (WS-BUS-05). Maintenance mode (WS-MNT-*). Smart-plug proxy for light/pump, RTC light schedule, RJ11 dimming verified. |
| M4 | Phase-1 grow goes live (**manual**) | **Not blocked by M1–M3**, under the interim rule **WS-DET-09** (06 §3): floor alarm only, plus a tray-dry check every 2 days. Phase 1 has no water movers, so the bus protects nothing yet. Needed: T1 trays, the WS-DET-08 battery floor alarm, light frame up with safety cords, WS-VER-01 48 h paper-towel tests passed for every phase-1 container. Plants go in, care is by hand (grow guides). Leak probes and the rack node are retrofitted as soon as M3 is done, and WS-DET-01/02 and WS-ALR-01 apply from then on. |
| M5 | Nodes in the app | Adoption + bindings, sensor charts, targets + sensor alerts → notification channels, sensor-triggered care tasks, calibration wizard, safety page + monthly test. (Plants, care tasks, the maintenance log and HOCl tracking already exist from MA.) |
| M6 | 3D scene | Procedural rack + system templates, live bindings, click-to-inspect. |
| M7 | Circulating systems | Grow tower (then NFT, RDWC): **T2 containment built first** (WS-CON-03); the pumped system types become creatable in the app, circulator profile, flow verification, night-off schedules, `lg_tower` vertical light bars, templates + 3D models. |
| M8 | Continuous volume | Bubbler (or alternative) level → litres. Prerequisite for addons. |
| M9 | Doser addon | Hardware, channel calibration, caps, `simulate` → `confirm` → `auto`, automation policies. |
| M10 | Exchanger addon | Clean/Dirty tanks, fill/drain jobs, volume accounting, `change` hand-off to the doser. |
| Later | — | ORP for HOCl, camera timelapse, HA bridge, energy reports, harvest stats per kWh and per litre, UPS for circulators |

## Repo layout (proposed)

```
hydro-core/
  docs/spec/            this spec
  data/species/         built-in species files (YAML, app v1)
  mise.toml             pinned Node + pnpm versions (local and CI)
  firmware/             PlatformIO (src/core, src/drivers, profiles/, platformio.ini)
  packages/shared/      domain Zod schemas shared by server and web (app v1)
  packages/protocol/    MQTT Zod schemas, topic helpers, JSON Schema, fixtures (M2)
  server/               Fastify backend
  web/                  React + r3f frontend
  deploy/               docker-compose.yml, mosquitto/, .env.example
  hardware/             wiring diagrams, safety-bus schematic, BOM, enclosure notes, max-release worksheets
```

## Resolved

| # | Question | Resolution |
|---|---|---|
| Q1 | Sensor tier | Budget everywhere (D11). The only upgrade is a K=1 EC board on the fruiting reservoirs, because the cheap one can't read past ~2 mS/cm. Plus a handheld pen as the reference. |
| Q2 | Light dimming | Main light = a ~200 W LED with a dimmer and, ideally, a 0–10 V input → 0–10 V from the rack node, verified at M3. If there's no usable input, `lg_main` is plug-only. Fixtures declare `dimming: none \| 0_10v` (01 §3.1). |
| Q3 | Relays vs. smart plugs | Smart plugs with a local API and metering for the 230 V light and air pump (D8). **Model still open** (Shelly or Tasmota; D8 allows a relay only as an enclosed, certified unit, never a bare module). Water pumps are 12 V DC on hydro-core nodes with hardware interlocks and the safety bus (D9, D10), so a leak stops them without depending on Wi-Fi. Night-off schedules run locally. |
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
