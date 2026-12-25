# Repository guidance

Rules for anyone changing this repository, including coding assistants. People should also read [CONTRIBUTING](CONTRIBUTING.md). When this file disagrees with the code, the code wins: fix this file.

Rhizel is a self-hosted, single-user, LAN-only plant manager: a pnpm monorepo with `server/` (Fastify, Drizzle, PostgreSQL + TimescaleDB), `web/` (React, Vite, offline PWA) and `packages/` (code both share, including the node protocol).

## Commands

```sh
mise install && pnpm install
pnpm dev:db          # TimescaleDB for development
pnpm dev             # API and web UI
pnpm lint
pnpm -r typecheck
pnpm -r test         # server tests need Docker (Testcontainers)
```

Run the last three before every commit. Setup details are in the [README](README.md#development).

## Rules that always hold

- **Water safety** ([spec 06](docs/spec/06-water-safety.md)) overrides every other document. Wi-Fi, MQTT and the server can never override an interlock or raise a cap; the network can only make the system more conservative.
- **Migrations** are forward-only and safe on a database that already has data: defaults or backfills for existing rows, never assume a fresh database. Generate with `pnpm -F @rhizel/server db:generate <name>`.
- **Backup and export:** every new table goes into both (`server/src/export/service.ts`, `server/src/backup/data.ts`), with a restore test.
- **Assistant (MCP) tools:** a new grower feature ships its tools in the same change. Settings, notifications and keys stay app-only. Destructive actions need the user's confirmation.
- **UI** follows the [style guide](docs/spec/08-ui-style-guide.md). A new thing uses an existing part; if none fits, change the part for every place, never a one-off. `web/test/one-look.test.ts` checks it. User-facing text lives in `web/src/strings/`.
- **Specs** in `docs/spec/` describe intent. A change that contradicts one updates it in the same PR.
- **Changelog:** a user-visible change gets one plain line under `Coming next` in [CHANGELOG.md](CHANGELOG.md). Don't bump versions.
- **Firmware** is the maintainer's and lives outside this repository.
- **Keep it generic:** no personal hostnames, addresses, hardware or secrets in files or commit messages.

## Where to read more

| Working on | Read |
|---|---|
| Server, API, web app | [04-server](docs/spec/04-server.md) |
| Nodes and MQTT | [03-mqtt-protocol](docs/spec/03-mqtt-protocol.md), [07-system-model](docs/spec/07-system-model.md) |
| Anything that moves water | [06-water-safety](docs/spec/06-water-safety.md) |
| Screens and styles | [08-ui-style-guide](docs/spec/08-ui-style-guide.md), [PRODUCT](PRODUCT.md), [DESIGN](DESIGN.md) |
| Deployment | [deploy/README](deploy/README.md) |
| What is planned | [05-roadmap](docs/spec/05-roadmap.md) |
