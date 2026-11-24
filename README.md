# Rhizel

*/ˈraɪ.zəl/ · RYE-zel · from Greek* rhiza, *"root"*

A calm, self-hosted plant manager for indoor growing. It keeps track of every plant in the home, whether it grows in hydroponics, soil or water or is still being propagated, with care reminders, readings, harvests and photos. It runs on a home server as an installable web app.

Next come its own ESP32 sensor nodes over MQTT, starting with static DWC systems (buckets and rectangular boxes), then a grow tower, NFT and RDWC, plus dosing and automatic drain/refill addons. Water safety comes first: nothing it runs may flood the home.

**Status:** the plant app (v1) and activity log are built. No assistant MCP endpoint or node firmware yet. For the grow itself, start with the [Getting started](docs/grow/README.md#getting-started) path or the [Build template](docs/build-template.md).

## What it's meant to be
Rhizel is designed as a modular, LAN-only monitoring and control platform for indoor growing — built for a living space where quietness and water safety come first:

- **One app for every plant:** hydroponic systems, soil pots, water-culture plants and propagation (seed batches, cuttings) all live in the same app, organised by room, each plant with its own timeline.
- **Modular hardware that plugs in later:** ESP32 nodes (rack, unit, satellite, soil, and later circulator, doser and exchanger addons) describe themselves over MQTT so the server discovers them without hard-coding node types.
- **Safety is local:** every water-moving actuator has hardware interlocks on its own node and on a wired fail-safe safety bus. Wi-Fi, MQTT and the server can only make the system more careful, never less.
- **Self-hosted and private:** runs on a small Linux host in Docker behind your own reverse proxy; no cloud dependency and no multi-user setup (remote access goes over your own VPN).

See the [overview](docs/spec/00-overview.md) and [roadmap](docs/spec/05-roadmap.md) for the full architecture and milestone order.

## What's built and what isn't

**Built (M0, MA, MB):**
- **Stack:** TypeScript monorepo (`packages/shared`, Fastify + TimescaleDB/Postgres server, installable React PWA) with Docker Compose deployment and single-user password auth.
- **Places & systems:** rooms, racks and static/passive systems (DWC, Kratky, hydroculture, soil pots, water culture) with container dimensions, grid/single lid maps, water-risk levels and leak-test commissioning.
- **Plants & propagation:** full plant lifecycle (stages, moves, ending), journal with undo, photos (EXIF stripped, thumbnails, HEIC conversion), health issues/treatments/scores, harvests with per-fruit weights and weekly stats, bulk import (CSV/YAML/Markdown), propagation vessels, seed batches and a graduate wizard.
- **Species:** built-in YAML species profiles with editable defaults and custom user species.
- **Care & notifications:** template and custom care rules (including learned watering intervals), manual pH/EC/temperature readings with out-of-range adjust tasks, Today view and quick log, PWA web push + Apprise services, daily digest with quiet hours and escalation, heartbeat dead-man switch, and CSV/JSON data export.
- **Activity log:** add-only audit trail recorded in the same transaction as every change, filterable `/activity` view, and attribution on timelines.
- **Assistants (MCP):** revocable assistant keys in Settings › Assistants and a built-in `/mcp` endpoint, so Claude Code can see what's due, find plants and places, log care and readings, set up systems and plants, read the grow guides, and record a leak test only on the grower's own confirmation. Every change shows in Activity under the key's name. Login is rate-limited.

**Not built yet:**
- **Software milestones next in line:** in-app backup & restore (MI), PWA offline queue (MC), seed stash (MH), cost & energy tracking (MF), and the REST API + plugin system including a 3D view plugin (MD, M6).
- **Hardware & automation:** ESP32 node firmware, MQTT protocol & broker integration (M1–M3, M5), simulated nodes, soil moisture nodes (MG), and anything that moves water — auto top-off (ME), circulating systems (M7), continuous volume sensing (M8), dosing (M9) and automatic drain/refill (M10).

## Running the app
- [Deploying](deploy/README.md): Docker Compose behind a TLS-terminating reverse proxy, backups, upgrades
- Development: `mise install`, `pnpm install`, `pnpm dev:db`, copy `.env.example` to `.env`, then `pnpm dev`

## Spec
0. [Overview, architecture & decisions](docs/spec/00-overview.md)
1. [Hardware](docs/spec/01-hardware.md)
2. [Firmware](docs/spec/02-firmware.md)
3. [MQTT protocol v1](docs/spec/03-mqtt-protocol.md)
4. [Server & web UI](docs/spec/04-server.md)
5. [Roadmap & open questions](docs/spec/05-roadmap.md)
6. [**Water safety**](docs/spec/06-water-safety.md) — overrides everything else
7. [System model & addons](docs/spec/07-system-model.md)

## Your build
- [Build template](docs/build-template.md) — copy to `docs/local/` and fill in your space, containers, plants and lights (kept out of git)
- [Getting started](docs/grow/README.md#getting-started) — the order to do things in, from nothing to a running grow

## Hardware
- [Pinout & circuit blocks](hardware/pinout.md)

## Growing
- [Grow guides](docs/grow/README.md) — germination, DWC setup, maintenance, light & crop basics

## Designs
- [App v1 — plant manager](docs/design/2026-11-20-plant-app-v1-design.md) — the first software milestone after the repo scaffold (MA, after M0)
- [App UI](docs/design/2026-11-21-app-ui-design.md) — visual tokens, component kit, phone and wide-screen layouts
- [Assistant & activity log](docs/design/2026-11-24-assistant-activity-design.md) — activity log (MB-1) and assistant keys + MCP (MB-2)
