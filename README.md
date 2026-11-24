<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
  <img alt="Rhizel — A calm, self-hosted plant manager for indoor growing" src="docs/assets/hero-dark.svg" width="100%" />
</picture>

<p align="center">
  <a href="https://github.com/Tymec/rhizel/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Tymec/rhizel/ci.yml?branch=main&style=flat-square&label=CI&color=2f7d4f&labelColor=191d1a" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2f7d4f?style=flat-square&labelColor=191d1a" alt="License: AGPL-3.0" /></a>
  <a href="deploy/README.md"><img src="https://img.shields.io/badge/Docker-self--hosted-2f7d4f?style=flat-square&labelColor=191d1a" alt="Docker self-hosted" /></a>
</p>

<p align="center">
  <a href="#what-its-for">What it's for</a> &nbsp;·&nbsp;
  <a href="#whats-built">What's built</a> &nbsp;·&nbsp;
  <a href="#hardware--water-safety">Hardware &amp; safety</a> &nbsp;·&nbsp;
  <a href="#running-it">Running it</a> &nbsp;·&nbsp;
  <a href="#roadmap">Roadmap</a> &nbsp;·&nbsp;
  <a href="#docs">Docs</a>
</p>

---

**Rhizel** (*RYE-zel*, from Greek *rhiza*, "root") keeps track of every plant in the home: hydroponic systems, soil pots, water culture, and propagation. Care reminders, readings, harvests, photos, an activity log, and an assistant MCP endpoint all live in one self-hosted app.

Next come its own ESP32 sensor nodes over MQTT, starting with static DWC containers, then a grow tower, NFT, and RDWC, plus dosing and automatic drain/refill addons. Water safety comes first: nothing Rhizel runs may flood the home.

> **Status:** The plant app (v1), activity log, and `/mcp` assistant endpoint are built. Node firmware and MQTT hardware come next. If you're setting up a grow itself, start with the [Getting started](docs/grow/README.md#getting-started) guide or the [Build template](docs/build-template.md).

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview-light.svg" />
  <img alt="Rhizel desktop and phone preview showing Today tasks, DWC lid map, and plant timeline" src="docs/assets/preview-dark.svg" width="100%" />
</picture>

## What it's for

Rhizel is built for a living space where quietness and water safety come first:

- **One app for every plant.** Hydroponics, soil pots, water-culture plants, seed batches, and cuttings all live in the same place, organised by room, each plant with its own timeline.
- **Fast to use next to the plants.** Built for one-handed phone use: steppers instead of typing, one-tap care actions, instant undo, and one daily digest instead of constant pings.
- **Modular hardware later.** ESP32 nodes (rack, unit, soil, and later circulator, doser, and exchanger addons) describe themselves over MQTT so the server discovers them without hard-coding node types.
- **Safety stays local.** Every water-moving actuator has firmware caps and hardware interlocks on its own node plus a wired fail-safe safety bus. Wi-Fi, MQTT, and the server can only make the system more careful, never less.
- **Self-hosted and private.** Runs on a small Linux box in Docker behind your own reverse proxy. No cloud dependency and no multi-user setup (remote access goes over your own VPN).

## What's built

| Area | What it does |
|---|---|
| **Places & systems** | Rooms, racks, and static/passive systems (DWC, Kratky, hydroculture, soil pots, water culture) with container dimensions, grid/single lid maps, water-risk levels, and leak-test commissioning. |
| **Plants & propagation** | Full plant lifecycle (stages, moves, ending), journal with undo, local photos (EXIF stripped, thumbnails, HEIC conversion), health issues and treatments, per-fruit harvest weights and weekly stats, bulk import (CSV/YAML/Markdown), propagation vessels, seed batches, and a graduate wizard. |
| **Care & notifications** | Template and custom care rules (including learned watering intervals), manual pH/EC/temperature readings with out-of-range adjust tasks, Today view and quick log, web push + optional Apprise (Gotify, Discord, ntfy, Telegram, 100+ services), daily digest with quiet hours and escalation, heartbeat dead-man switch, and CSV/JSON export. |
| **Species** | Built-in YAML species profiles with editable defaults and custom user species. |
| **Activity log** | Add-only log written in the same transaction as every change, filterable `/activity` view, and attribution on plant timelines. |
| **Assistants (`/mcp`)** | Revocable assistant keys in **Settings › Assistants** and a built-in `/mcp` endpoint so Claude Code can check what's due, find plants and places, log care and readings, set up systems and plants, read the grow guides, and record a leak test only after you confirm. |

## Hardware & water safety

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg" />
  <img alt="Rhizel overview: home server app today, modular ESP32 hardware and wired safety bus next" src="docs/assets/architecture-dark.svg" width="100%" />
</picture>

Everything that moves water follows [**06-water-safety.md**](docs/spec/06-water-safety.md), which overrides every other spec in this repo. Containment trays, local node caps, and the `< 100 ms` wired safety bus keep working even if the server, broker, or Wi-Fi goes down.

## Running it

### Docker Compose

Two containers (`db` with TimescaleDB and `server` serving the API and web app) behind your own TLS-terminating reverse proxy. Budget is around 1.5 GB RAM; an idle stack uses well under 200 MB.

```sh
cd deploy
cp .env.example .env
# Fill in POSTGRES_PASSWORD, SESSION_SECRET, APP_PASSWORD_HASH, PUBLIC_BASE_URL, and TZ
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/api/health   # → {"ok":true}
```

See [**deploy/README.md**](deploy/README.md) for password hashing, reverse proxy setup (including `/mcp`), notifications, backups, and upgrades.

### Development

```sh
mise install                  # Node 22 + pnpm 10
pnpm install
pnpm dev:db                   # TimescaleDB on localhost:55432
cp .env.example .env          # set APP_PASSWORD_HASH (see deploy/README.md)
pnpm dev                      # Fastify API + Vite web app
```

### Releases and the changelog

A release is a `vX.Y.Z` git tag; images built in between report "X.Y.Z + N changes" (`GET /api/version`). The app
shows [`CHANGELOG.md`](CHANGELOG.md) as its changelog and its "What's new" note, so it keeps one strict shape (a test
checks it): every change a user would notice adds one plain line under **Coming next**.
`mise exec -- scripts/release.sh X.Y.Z` moves those lines under the new version, tags it, pushes, and creates the
GitHub release; CI then publishes the `:X.Y.Z` image.

## Roadmap

Full milestone order and open questions live in [docs/spec/05-roadmap.md](docs/spec/05-roadmap.md).

| Area | What's in it | Status |
|---|---|---|
| **Plant app (v1)** | Rooms, systems, plants, propagation, species, care & Today, push/Apprise, Docker setup | Done |
| **Activity log & MCP** | Add-only activity log, revocable assistant keys, `/mcp` endpoint, login rate limit | Done |
| **Software next** | In-app backup & restore (DB + photos), offline write queue, seed stash, cost & energy tracking | Next |
| **First ESP32 nodes** | Unit & rack nodes, MQTT protocol v1, simulated nodes, wired safety bus, soil moisture nodes | Planned |
| **API, plugins & 3D** | Keyed REST API, out-of-process plugins, Home Assistant MQTT bridge, 3D view plugin | Planned |
| **Water-moving addons** | Auto top-off, circulating systems (tower, NFT, RDWC), volume sensing, 6-channel doser, drain/refill exchanger | Planned |

## Stack

| Layer | Tools |
|---|---|
| **Frontend** | React, TypeScript, Vite, TanStack Query, plain CSS tokens |
| **Backend** | Fastify, TypeScript, Drizzle ORM, Zod, `@modelcontextprotocol/sdk` |
| **Data & deploy** | PostgreSQL 16 + TimescaleDB, distroless Node 22 image, Docker Compose, optional Apprise |
| **Repo tooling** | pnpm monorepo (`packages/shared`, `server`, `web`), Biome, Vitest + Testcontainers, mise |
| **Hardware (next)** | ESP32 (PlatformIO), MQTT (Mosquitto), wired safety bus |

## Docs

<details open>
<summary><strong>Specs</strong></summary>

0. [Overview, architecture & decisions](docs/spec/00-overview.md)
1. [Hardware](docs/spec/01-hardware.md)
2. [Firmware](docs/spec/02-firmware.md)
3. [MQTT protocol v1](docs/spec/03-mqtt-protocol.md)
4. [Server & web UI](docs/spec/04-server.md)
5. [Roadmap & open questions](docs/spec/05-roadmap.md)
6. [**Water safety**](docs/spec/06-water-safety.md) — overrides everything else
7. [System model & addons](docs/spec/07-system-model.md)

</details>

<details open>
<summary><strong>Growing, deploy &amp; hardware</strong></summary>

- [Deploying](deploy/README.md) — Docker Compose, reverse proxy, notifications, backups, upgrades
- [Grow guides](docs/grow/README.md) — germination, DWC setup, maintenance, light & crop basics
- [Build template](docs/build-template.md) — copy to `docs/local/` to plan your space, containers, plants, and lights (git-ignored)
- [Pinout & circuit blocks](hardware/pinout.md) — node pinouts and safety-bus wiring

</details>

<details>
<summary><strong>Designs</strong></summary>

- [App v1 — plant manager](docs/design/2026-11-20-plant-app-v1-design.md)
- [App UI](docs/design/2026-11-21-app-ui-design.md) — visual tokens, component kit, phone and wide-screen layouts
- [Assistant & activity log](docs/design/2026-11-24-assistant-activity-design.md) — activity log and `/mcp` assistant keys

</details>

## Security & license

- Security notes and reporting: [SECURITY.md](SECURITY.md)
- License: [AGPL-3.0](LICENSE)
