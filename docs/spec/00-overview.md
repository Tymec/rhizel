# Rhizel — System Overview

> Status: **v0.4** (2026-12-01; the app half is built, nodes run as simulations until the hardware exists). This is the source of truth for the project. The specs describe requirements and capabilities; named parts are examples or tested references. A concrete build (containers, crops, lights, host) is the owner's own business and is kept outside the repo.

## 1. Goal

A modular, self-hosted monitoring and control platform for indoor hydroponics. Growing systems (DWC, Eurobox DWC, grow tower, NFT, RDWC, …) and **addons** (dosing, automatic drain/refill, …) are made of ESP32 **nodes** that describe themselves over MQTT. A dockerized server auto-discovers them, shows them in the app (a 3D view comes as a plugin, M6), tracks targets, sends alerts, keeps a maintenance log and, once addons exist, coordinates automation.

It is built for one person, but new system types and addons should need **a new preset and a new driver, not a redesign**. [07-system-model.md](07-system-model.md) defines how.

**Beyond hydroponics (a bonus):** soil plants, plants living in water and propagation (seed batches, cuttings) are tracked in the same app, organised by room. Every plant is its own record with a full history. The **app is built first**, before any node; nodes and addons plug into it as they become ready (D19).

The app half also has an assistant endpoint (MCP) with an activity log of every change, backup and restore, an offline queue for the phone, a seed stash, a wishlist, gear and costs, sensor nodes (simulated until the hardware exists) and versioned releases with a changelog. Per-feature detail is in the [design docs](../design/), web UI implementation rules are in [08-ui-style-guide.md](08-ui-style-guide.md), and what's built is in [05](05-roadmap.md).

### Top priorities, in order
1. **Never flood the home.** See [06-water-safety.md](06-water-safety.md). It overrides every other doc.
2. **Never kill the plants through automation.** Fail toward "do nothing" for dosing and draining. Fail toward "keep running" for aeration.
3. **Quiet.** This lives in a living space, not a balcony or sunroom.
4. Modularity and extensibility.
5. Nice UI.

### Non-goals (for now)
- Multi-user, multi-tenant or cloud hosting. The system is LAN-only; remote access goes through a VPN (Tailscale/WireGuard).
- Home Assistant as a dependency. A bridge may come later.
- Any connection to the building's water supply or drain (see WS-PRV-01).

## 2. Environment & constraints

| Constraint | Consequence |
|---|---|
| Indoors, in a living space that may be rented | No drilling into walls. Containers sit on a freestanding **metal rack** (sized from the trays, see below), each in its own leak-sensed tray (06 §2). Lights hang from a separate freestanding frame (garment rack style). |
| Rack footprint | **Size the rack from the trays, not the containers.** T1 trays extend ≥ 5 cm past each container (WS-CON-01): a 20 L bucket needs a ≥ 40 cm tray, a 40 × 30 cm box ≥ 50 × 40 cm. N trays in a row need **Σ(tray widths)** of shelf, so check that sum against the shelf before buying. Measure the tray *floor*, not just the rim, since mortar tubs taper. |
| Water + 230 V in a living space | Defense in depth against leaks (06), a **30 mA RCD** on the rack's feed, **no DIY 230 V wiring** (D8), and every installed water-moving pump is **low-voltage DC** (D9). Hand-held drain pumps fall under the supervised-work exception (WS-PRV-05). |
| Quiet | Noise budget in [06 §7](06-water-safety.md). Noisy operations (dosing, draining) only run outside quiet hours. |
| Server host | Any small amd64 or arm64 Linux box running Docker (resource budget in 04 §1). |

## 3. Phase 1 & future systems

Phase 1 (M4) is a handful of static T1 systems with no water movers: typically DWC buckets and a rectangular grid DWC box, plus passive containers (Kratky, hydroculture) that need no node. The spec doesn't fix the crops or the parts.

### Future (design for it now, build later)
| Kind | Items |
|---|---|
| Growing systems | More DWC buckets and Euroboxes, **grow tower** (PVC, 1.0–1.5 m), **NFT**, **RDWC** (central reservoir + N buckets) |
| Addons | **Doser** (Part A, Part B, pH-down/X, HOCl; dosing driven by sensor values, like a multi-material unit on a 3D printer), **Exchanger** (automatic drain/refill with Clean and Dirty tanks, like a robot mop's base station) |

## 4. Architecture

The target architecture. Built so far: the broker, ingest, notifications and the web UI; rules (targets, alerts and sensor tasks, M5a); automation comes with the addons (M9+).

```
            ┌──────────────── Docker host (any small 64-bit box) ────────────────┐
            │  mosquitto  ◄──►  Rhizel server (TS)  ◄──►  TimescaleDB       │
            │                    rules · automation · notify        · web UI    │
            └───────────────────────────────▲───────────────────────────────────┘
                                            │ MQTT (Wi-Fi)
   ┌────────────┬────────────┬──────────────┼─────────────┬──────────────┬──────────────┐
   │            │            │              │             │              │              │
┌──┴───┐    ┌───┴──┐     ┌───┴──┐       ┌───┴───┐     ┌───┴───┐      ┌───┴────┐    ┌────┴────┐
│ rack │    │ unit │     │ unit │       │ unit  │     │ doser │      │exchanger│   │  smart  │
│ node │    │bucket│     │bucket│       │eurobox│     │(addon)│      │ (addon) │   │ plugs   │
└──┬───┘    └──┬───┘     └──┬───┘       └──┬────┘     └──┬────┘      └───┬────┘    └─────────┘
   │           │            │              │             │               │    light, air pump
   └───────────┴────────────┴──── wired SAFETY BUS ──────┴───────────────┘    (230 V, metered)
         (fail-safe loop: any node can trip it, every water mover obeys it, no Wi-Fi needed; phase-1 unit nodes are on it only when fitted, 01 §1)
```

### Node roles (presets of one firmware)
| Role | What it is | Moves water? |
|---|---|---|
| `rack` | Leak trays + floor sensor, buzzer, room climate, light dimming, **safety bus master**, proxy for the smart plugs | No |
| `unit` | One reservoir's sensors: pH, EC (→ TDS), water temp, level | No |
| `pot` | Battery node on one passive pot (soil, hydroculture, Kratky, water culture): moisture or a level float, water temp, climate, light (01 §2a) | No |
| `satellite` | Level and leak only, for RDWC buckets or tower top tanks | No |
| `circulator` | Pump + flow + level for tower, NFT and RDWC loops (often merged into a `unit`) | **Yes** |
| `doser` *(addon)* | N peristaltic channels | **Yes** (ml-scale) |
| `exchanger` *(addon)* | Drain/refill pumps, clean and dirty tanks | **Yes** (litre-scale) |

### Hard rules
- **R1 — Safety is local.** Every water-moving actuator has its interlocks wired to **its own node** or to the **wired safety bus**. Wi-Fi, MQTT and the server can only make the system *more* careful, never less.
- **R2 — The server is the brain, nodes are guarded executors.** The server decides *when* to dose or exchange. The node enforces hard limits it will not exceed whatever it is told.
- **R3 — Everything is an entity.** Nodes describe themselves. The server never hard-codes a node type.

## 5. Decisions log

| # | Decision | Chosen | Why |
|---|---|---|---|
| D1 | Node topology | Per-reservoir nodes + one rack node per rack + addon nodes, plus battery pot nodes on passive pots | Shared things have exactly one owner. Modular. |
| D2 | Firmware | Custom C++, PlatformIO, Arduino-ESP32 core | Full control over protocol, safety and calibration |
| D3 | Server stack | TypeScript end to end (Fastify, MQTT.js, React; react-three-fiber in the 3D plugin) | One language, shared protocol types |
| D4 | TDS | Computed from EC | A "TDS meter" is an EC meter |
| D5 | Config model | Pin mapping = build-time profile. Runtime config = desired/reported over MQTT, persisted in NVS. | Works without the server |
| D6 | Time-series DB | TimescaleDB | Retention + continuous aggregates |
| D7 | Notifications | **PWA web push** built in + any number of services through **Apprise** (Gotify, Discord, ntfy, Telegram, …), each choosing what it receives; a **heartbeat** link (healthchecks.io, Uptime Kuma, …) as the dead-man switch | No Node library covers as many services as Apprise; its API container is optional and stateless. Every notification deep-links into the app. The heartbeat's watcher alerts from outside when the server stops calling. |
| D8 | 230 V loads (light, air pump) | **Off-the-shelf smart plugs with a local API and power metering**, proxied by the rack node. Model not fixed yet: e.g. Shelly Plug S Gen3 / Plus Plug S, or a Tasmota plug (Nous A1T). | No DIY mains in a rental, built-in power metering, a local "re-enable after 15 min" fail-safe for the air pump. A bare relay module would mean DIY 230 V wiring, which this rule exists to avoid; revisit only with an enclosed, certified relay. |
| D9 | Installed water-moving pumps | **12 V DC only**, MOSFET-switched by a Rhizel node | Interlocks are local and in hardware. Never on a smart plug. |
| D10 | Cross-node safety | **Wired fail-safe safety bus** (06 §4) | A leak anywhere stops every water mover within 100 ms of confirmed detection (debounce, ≤ 100 ms, comes on top; 02 §3) with no network |
| D11 | Sensor budget | Budget boards everywhere; only the EC board is upgraded where the cheap one runs out of range (01 §2) | Cost. Accuracy is backed by calibration reminders and a handheld pen. |
| D12 | System model | Rack → System (container + site layout) → Reservoir and Sites, with entities *bound* to reservoirs. A Eurobox is `dwc` with a `grid` layout, not its own type. | Covers DWC, RDWC, NFT, tower and addons without special cases (07) |
| D13 | Plumbing | **No penetrations below the waterline** where avoidable. Level is sensed through the wall. | The grommet is the most likely leak point |
| D14 | Doser channels | 6-channel board, 4 fitted: Part A, Part B, pH-down, HOCl. Spares for Cal-Mag and pH-up or a 3rd nutrient part. | Covers 2-part and 3-part nutrient lines without a hardware redesign |
| D15 | Containment | Tiered: T1 shallow per-container trays for static DWC, T2 capacity-rated containment for anything with pumps (06 §2) | Phase-1 practicality without lowering the bar for pumped systems |
| D16 | Lighting | Freestanding light frame. Lights are modelled as fixtures in light groups, each group with its own plug, dimming and schedule. Typically one strong group for tall fruiting plants and smaller groups for short crops. | Supports overhead panels now and vertical tower bars later. Plants of very different heights can't share one fixture. |
| D17 | Maintenance mode | A timed mode (one tray, a group of trays or one T2 containment) that mutes the buzzer for expected drips while servicing. The bus still trips, and the floor sentinel is never muted (06 §5.1). | Without it, every lid lift is a critical alarm, and alarms that are always going off get ignored. |
| D18 | Plants & places | **Plants are first-class records** (origin, stages, placements, photos, health, harvests), placed in a site or a propagation vessel over time. A **Location (room)** sits above racks and free-standing systems. Soil and water plants are system types (`soil_pot`, `water_culture`). | Full per-plant history and telemetry, and one place for every plant in the home (07 §1, §1b) |
| D19 | Build order | **App first** (plants, rooms, propagation, care tasks, manual logs), then nodes and addons plugged in one by one (milestone MA, 05) | The plants exist today; the nodes are months away. Using the app early exposes spec problems. |
| D20 | Species data | Built-in species files in the repo + user-made species and edits in the DB. Online databases maybe later. | Tens of species, not thousands. Hydro targets aren't in houseplant databases. |
| D21 | Node hardware | **One core board** (ESP32-S3, ports, status light, optional battery) used by every role, plus a **carrier board per role** (01 §1a). Pot nodes are a core on battery; level floats there, XKC-Y25 on unit nodes. | One board made in quantity; new sensors plug into standard ports instead of needing a new board. |

## 6. Spec index
[01 Hardware](01-hardware.md) · [02 Firmware](02-firmware.md) · [03 MQTT protocol](03-mqtt-protocol.md) · [04 Server](04-server.md) · [05 Roadmap](05-roadmap.md) · [06 Water safety](06-water-safety.md) · [07 System model & addons](07-system-model.md) · [08 UI style guide](08-ui-style-guide.md) · Per-feature designs: [docs/design/](../design/)
