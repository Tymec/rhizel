# hydro-core

Modular ESP32 + MQTT monitoring and control for indoor home hydroponics: static DWC systems (buckets and rectangular boxes) first; a grow tower, NFT and RDWC later; plus dosing and automatic drain/refill addons. A self-hosted web app auto-discovers the nodes and also tracks every plant in the home (soil, water, propagation). Water safety comes first.

**Status: specs only, no code yet.** Start with the [Getting started](docs/grow/README.md#getting-started) path or the [Build template](docs/build-template.md); the plan for the first code is in [Implementation plans](docs/superpowers/plans/README.md).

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
- [App v1 — plant manager](docs/superpowers/specs/2026-11-20-plant-app-v1-design.md) — the first software milestone after the repo scaffold (MA, after M0)
- [Implementation plans](docs/superpowers/plans/README.md) — app v1 is built in three plans; plans 2 and 3 are written after plan 1 is built

## Plans
- [Backlog](docs/plans/backlog.md) — addons, future systems, ideas
