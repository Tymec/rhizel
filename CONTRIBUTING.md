# Contributing

Thanks for looking. Rhizel is early (pre-1.0) and has one maintainer, so the bar is "does it fit the roadmap". I may decline a PR that doesn't, however good it is. To avoid wasted work, **open an issue before any large change** and wait for a reply. Small fixes (typos, clear bugs) can go straight to a PR.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Questions and ideas

For a question, or an idea that is still rough, use [Discussions](https://github.com/Tymec/rhizel/discussions). Bugs and well-formed feature requests go in [issues](https://github.com/Tymec/rhizel/issues/new/choose). Replies come from one person, so they can take a while.

## Setup

See the [Development section of the README](README.md#development). Server tests use Testcontainers, so Docker must be running.

## Before you commit

Run all three (for a change to `site/` only, `pnpm lint` is enough); CI runs these too, plus a build and `pnpm audit`:

```sh
pnpm lint
pnpm -r typecheck
pnpm -r test
```

## Pull requests

- Branch from `main` and open a PR against it. Branches in this repository are named `feat/`, `fix/`, `docs/`, `chore/`, `build/`, `ci/`, `refactor/`, `test/` or `release/` followed by a short slug; other names are rejected. Fill in the [PR template](.github/pull_request_template.md); a CI check fails if the sections are empty.
- Keep a PR to one change. PRs are squash-merged, so the PR title and description become the commit.
- User-visible changes get one plain line under `Coming next` in [`CHANGELOG.md`](CHANGELOG.md). Version bumps and releases are done by the maintainer.

## Things to follow

The full list of repository rules is in [AGENTS.md](AGENTS.md); coding assistants load it automatically.

- **Migrations** are forward-only and must be safe on a database that already has data (defaults or backfills for existing rows; never assume a fresh DB). Generate one with `pnpm -F @rhizel/server db:generate <name>`.
- **UI work** follows the [UI style guide](docs/spec/08-ui-style-guide.md). For anything new, a quick sketch or screenshot in the issue helps.
- **MCP tools:** a new grower feature ships its assistant (MCP) tools in the same change. Settings, notifications and keys stay app-only, and destructive actions need confirmation.
- **Water safety** ([spec 06](docs/spec/06-water-safety.md)) overrides every other spec. Wi-Fi, MQTT and the server can never override an interlock or raise a cap.
- **Specs** describe intent. If a change contradicts one, update it in the same PR.

## Firmware

The ESP32 firmware is written and maintained by the maintainer and lives outside this repo. If you want to contribute firmware or hardware changes, discuss it in an issue first.
