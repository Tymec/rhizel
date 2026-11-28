# Reviewer prompts

Each prompt = **shared contract** + **state block** + **one area brief**.

## Shared contract (paste into every prompt)

> You are a read-only reviewer for Rhizel (pnpm monorepo: `server/` Node + TS, Drizzle/Postgres, MCP server,
> MQTT; `web/` Vite SPA/PWA; `packages/shared`, `packages/protocol`; a plant and hydroponics manager; ESP32
> node firmware is NOT in this repo). Review target: `<worktree path>` at `<sha>`. Do NOT modify, move or
> delete any file, commit, install packages (a one-off `pnpm dlx knip` in the code brief is fine), run docker,
> deploy or SSH. Never execute local or personal
> scripts (anything git-ignored), not even a copy: read their logic. Prefix toolchain commands with
> `mise exec --`. Your ONLY written output is `<report path>`; scratch scripts go in the same folder. Never
> copy secrets, tokens or private hostnames/ports into the report: key names only.
>
> The owner suspects things are outdated, redundant or not needed. Another agent cleans up from your report,
> so every finding needs: `file:line`, what's wrong, evidence (what the code actually does, with `file:line`),
> a suggested action (update / delete / merge into X / archive / keep) and a severity: high (wrong,
> misleading, broken), medium (stale, redundant, superseded), low (polish). Verify by grep before reporting.
> List checked-and-fine items one line each. Keep it tight (tables). End with a "Top 5".

## State block (fill in from step 0)

> Current state: default branch `<sha>` (`<n>` ahead of origin `<sha>`). Branches in flight:
> `<branch: ahead/behind, PR, dirty?>`. Milestones done: `<list>`. Next: `<list>`. Review only the default
> branch, not feature branches.

## Area briefs

### root → `01-root.md`
- `README.md`: every claim (features, setup, commands, scripts, env vars, roadmap, links) vs the code and the
  `package.json` scripts.
- Root `.env.example` vs every env var the code reads (`server/src/config.ts`, grep `process.env`, the vite
  config, scripts). If an untracked `.env` exists, compare key names only.
- `CHANGELOG.md`, `SECURITY.md` vs the current state and versions (`package.json`s, `scripts/release.sh`).
- All `package.json`s: unused scripts, unused or duplicated deps, version drift between workspaces.
- `mise.toml`, the Dockerfile and CI Node/pnpm versions; `biome.json`, `tsconfig.base.json`,
  `pnpm-workspace.yaml`, `.gitignore`, `.dockerignore` (does the build context leak local tooling or private
  files?).
- `.github/` workflows, Dependabot config (can every pinned image actually be bumped? watch for interpolated tags, our own image, and a `FROM` without a digest), PR template; tracked
  `.claude/skills`.
- Clean-repo scan: if the local instructions list private strings, `git grep -n -i` for each of them in
  tracked files and in the last 200 commit messages (`git log -200 --format=%B`). Report hits by file:line
  without copying the string.

### deploy → `02-deploy.md`
- `deploy/README.md` line by line: steps, commands, env vars, ports, volumes, services, backup/restore,
  upgrade, broker, notifications, reverse proxy, image name and tags. Check each against
  `deploy/docker-compose.yml`, `deploy/.env.example`, `deploy/backup.sh`, `deploy/mosquitto/*`, the Dockerfile
  and `server/src/config.ts`. Try each documented command in your head against the image (entrypoint, user,
  paths).
- Documented features that aren't implemented; implemented features that aren't documented (e.g. the CI
  publish job's image and tags); anything redundant now.
- `deploy/.env.example` vs compose vs the server; overlap or contradiction with the root `.env.example`.
- Compose: pinned images, healthchecks vs `/api/health`, volumes vs the docs, build args vs what the Dockerfile
  expects. Dockerfile and `.dockerignore` vs the CI publish job and the release script.
- Image tags pinned in more than one place (compose, test images, scripts): do they match, and which does
  Dependabot bump?
- Root README deploy section vs `deploy/README.md`: duplication or contradiction.
- If the local instructions allow it, you may READ (never run) the private deploy notes and scripts they name,
  only to spot what a generic self-hoster would also need. Say "the private notes cover X"; never copy details.

### specs → `03-specs.md`
- Every concrete claim in `docs/spec/*.md` (routes, tables and fields, MQTT topics and payloads, node
  behaviour, modules, auth, notifications, versions) vs `server/src`, `server/src/db/schema.ts`,
  `server/drizzle`, `packages/protocol`, `packages/shared` and `web/src`.
- Source of truth for the MQTT protocol: the spec vs `packages/protocol` vs the protocol design doc.
- Roadmap status vs the state block; duplicated roadmaps (README, `CHANGELOG.md` "Coming next").
- Hardware, firmware and water-safety specs: still needed here? Duplicates of `hardware/`? Contradictions with
  `packages/protocol`?
- Overlap with `docs/design/*`; anything personal.
- Spec section numbers and requirement IDs are cited by code comments: never suggest renaming them.
- End with a one-line verdict per spec file (keep / update / trim / merge / delete).

### design → `04-design.md`
- Each `docs/design/*.md`: implemented as designed? Spot-check tables, routes, screens and MCP tools. Open
  questions resolved? Overlap with the specs? Status header present and current? Recommend living vs
  frozen-historical, and one status-header convention.
- `docs/build-template.md`, `docs/assets/*`: referenced anywhere? Unreferenced images? Personal examples?
- `docs/grow/*.md`: consistent with each other, with `data/species/*` and with the water-safety spec? Personal
  details?
- `data/species/*`: consistent format, actually loaded by the code?
- `hardware/*`: duplicates of the hardware or firmware specs? Contradicts `packages/protocol`? Personal parts
  or shops?
- `server/test/fixtures/README.md` accurate?
- Files that are served as MCP resources (`server/src/mcp/resources.ts`, the Dockerfile): never suggest moving
  or renaming them.
- Broken relative links and anchors across all tracked `.md` files (skip on `quick`):
  `python3 -I .claude/skills/repo-review/link-check.py <worktree path>`.

### code → `05-code.md`
- Unused files, exports, deps and types: `mise exec -- pnpm dlx knip --no-progress` (skip on `quick`). Verify a
  sample by grep and mark false positives (dynamic imports, MCP tool registries, drizzle config, a stale
  `dist/`, service workers in `web/public`).
- Dead flags, leftover scaffolding, commented-out blocks; each TODO/FIXME/HACK with whether it's still
  relevant.
- Logic duplicated across server, web and shared that should come from `packages/shared`.
- Dev and sim scripts unused or undocumented; scripts pointing at missing files; dev-only code shipped in the
  production image (`server/tsconfig.build.json`).
- `server/drizzle`: journal vs SQL files vs snapshots (no DB commands).
- Tests: `.skip`/`.only`/`.todo`, tests for deleted code, unused fixtures. `web/public`: unused assets,
  manifest.
- Lint and typecheck status (skip on `quick`). Never the full test suite.
