# Review guide

For a fresh-context reviewer. Rules are in `AGENTS.md`; specs in `docs/spec/`. When they disagree with the code, say so.

## Failure in this repo means
- Water safety weakened: Wi-Fi, MQTT, the server, an assistant key, a lux/gear/area reading or a node button can raise a cap, override an interlock or move water, instead of only making the system more conservative (AGENTS.md, spec 06; PRs on MG pot node, MZ slices 1 and 2).
- A migration that breaks on a database with data: no default or backfill for existing rows, assumes a fresh DB, or is not forward-only (AGENTS.md; PRs `0025`, `0026`, `0029`, `0030`, `0031`: backfills, duplicate removal before a unique index).
- Data missing from backup, export or restore: a new table or column not in `server/src/export/service.ts` and `server/src/backup/data.ts`, no restore test (including restore from an older backup), or a restore lock-order deadlock `40P01` (AGENTS.md; PRs MZ 1-3, restore deadlock fix).
- Offline queue loses or duplicates writes: queued writes without `Idempotency-Key`, a task action without `seen_at` conflict handling, a stale offline cache after an API shape change, a lost `at` (spec 04 `offline`; PRs "offline cache version is bumped", tool upkeep "works offline").
- Auth or assistant-key leaks: a route or MCP tool reachable without a session or the right key scope (`mcp`, `dev`), dev routes live without their flag, a delete or ending action without grower confirmation, settings/keys/notifications/anything moving water exposed to assistants (AGENTS.md, spec 04 `auth`, `keys`, `mcp`; PRs dev clock and simulated-node flags).
- Server stalls or races: sync CPU-heavy work on the event loop (the time-zone stall), timers beyond Node's limit, check-then-write races (ending a plant vs adding a health issue), duplicate device events (`button_press`) (PRs "stop the server stalling", "ending a plant resolves its health issues", MG).
- User text or data written unsafely: CSV cells starting with `=`, `+`, `-`, `@` unescaped (PR "CSV export writes formula-like text as text"); personal hostnames, addresses or secrets in files (AGENTS.md).

## Evidence
- Every finding gives `file:line` and either a failing reproduction (test, request, SQL) or step-by-step reasoning from the code.
- No evidence, no finding. Say "unverified" rather than guessing, and name what you could not run.
- Quote the AGENTS.md or spec rule a finding breaks, when there is one.

## Recheck these paths
- `server/src/safety/`, `server/src/nodes/`, `server/src/rules/`, `server/src/ingest/`, `docs/spec/06-water-safety.md`
- `server/drizzle/` and `server/src/db/` (migrations, schema)
- `server/src/backup/`, `server/src/export/` (and their restore tests)
- `server/src/auth/`, `server/src/keys/`, `server/src/mcp/`, `server/src/sim/` and `/api/dev/` routes
- `server/src/offline/`, `web/src/offline/`, `web/src/staleApp.ts`
- `server/src/care/` (task and reminder logic)
- A new user-facing string outside `web/src/strings/`, or a feature without its MCP tools (`server/src/mcp/tools/`)

## Skip
- Lint, formatting, import order and types: CI runs `pnpm lint` (biome) and `pnpm -r typecheck`.
- Dependency bumps and `pnpm audit` output, Docker image builds, docs-only PR wording.
- Style choices the code already follows consistently.

## Nits
- Report at most five, last, under a "Nits" heading, one line each. Drop the rest.
