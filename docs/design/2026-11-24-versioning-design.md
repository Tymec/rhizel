# Versioning, changelog and "What's new" (MJ)

> **Status:** Built · 2026-11-24 · milestone MJ · Historical record: code and docs/spec are the source of truth.

## Why

Every later milestone should ship as a release with notes the grower can read in the app, and MI's backups need
to say which version made them. Today nothing is versioned: every push to `main` becomes `:latest`, all packages
say `0.1.0`, there are no tags.

**Goals:** the running app knows its version and commit; a changelog readable offline; a calm, one-time
"What's new" after an upgrade; an optional check for newer releases.
**Non-goals:** auto-updating, update buttons, release notes per commit.
**Anti-goals:** a sheet after every deploy; a badge that nags; anything that phones home without being asked.

## Approaches considered

- What counts as a release: **(picked) a version the owner chooses to cut** (`vX.Y.Z` tag); pushes in between
  show as "0.5.0 + 12 changes". Rejected: every push a release (auto patch bump) and calendar versions per
  deploy, because "What's new" would fire after nearly every deploy.
- Changelog storage: **(picked) one `CHANGELOG.md` in a strict shape, parsed by `@rhizel/shared`**, a test failing
  on a broken shape. Rejected: a typed data file with a generated Markdown copy (two files, a build step, and
  writing a sentence means editing code).

## Releases and versions

- A release is a git tag `vX.Y.Z` on `main`, cut only when the owner says "release". `0.x` for now: minor per
  milestone, patch for a batch of fixes; `1.0` is the owner's call. **The first release is MJ itself, `v0.1.0`**,
  whose notes summarise everything built so far in a few lines.
- `scripts/release.sh X.Y.Z` (tracked, generic): checks a clean tree on `main`, moves "Coming next" under
  `## X.Y.Z — <today>`, commits `release: vX.Y.Z`, tags, pushes the commit and tag, and runs
  `gh release create vX.Y.Z` with that section as the notes. CI already publishes `:X.Y.Z` / `:X.Y` on `v*` tags.
  *Changed later:* releases now go through a release PR. `release.sh check|prepare|tag X.Y.Z` refuses a version
  that isn't newer, and a jump (a major, or skipped numbers) without `--allow-jump`; `prepare` commits the
  changelog move on a release branch, and `tag` tags the merged commit on `main` and makes the GitHub release. The
  `update-version` skill (`.claude/skills/update-version/`) runs the whole flow.
- The tag is the only source of the version; the `package.json` versions are left alone (private packages).

## Version in the image

- CI checks out with full history (`fetch-depth: 0`) and passes `git describe --tags --long --always` and the
  short SHA as Docker build args (`RHIZEL_DESCRIBE`, `RHIZEL_COMMIT`); the Dockerfile turns them into env vars.
  The owner's local-build deploy passes the same args. Without them (dev, tests) the version is `dev`.
- The server parses the describe string once: `{ version: "0.1.0" | "dev", commit, commits_since }` (before the
  first tag: `version: "dev"` with the commit).
- **`GET /api/version`** (no login, like `/api/health`): `{ version, commit, commits_since }`. Reveals nothing a
  visitor can't get from the public image.

## Changelog

Root `CHANGELOG.md`, in this exact shape:

```md
# Changelog

## Coming next

- Leaving with a key you haven't copied now asks first.

## 0.1.0 — 2026-11-24

- Plants, rooms, systems and propagation, with care tasks, reminders and notifications.
```

- Plain words about what the grower will notice, never commit titles. Every commit with a visible change adds a
  line under "Coming next" (repo rule for agents; goes in the release notes for contributors).
- `parseChangelog(md)` in `@rhizel/shared` → `{ upcoming: string[], releases: { version, date, items }[] }`. It
  throws on anything else: unknown headings, versions not strictly descending, bad dates, empty releases.
  A shared test parses the real file, so a broken changelog fails CI.
- The web app bundles it (`?raw` import), so the changelog works offline. It stays generic like the rest of the repo.

## What the grower sees

- **Settings › General, an "About" group at the bottom:** a row "Version 0.1.0" (past the tag: "Version 0.1.0+abc1234",
  sub "12 changes since 0.1.0"; at the tag the sub is the commit) that opens the **Changelog** page, and the switch "Check for new versions".
- **Desktop sidebar:** a small muted "v0.1.0" (or "v0.1.0+abc1234" past the tag) under Activity, linking to the Changelog.
- **Changelog page** (`/settings/changelog`): versions newest first, each with its date and lines. When the build is
  ahead of its tag, the "Coming next" lines show first, headed by the build version ("0.1.0+abc1234", or "In this build" on a dev build) with "not yet released".
- **"What's new" sheet:** once, on the first load after the version number goes up. It lists every release newer
  than the last one seen and up to the running one, newest first; "Got it" closes it for good on every device.
  Never on a `dev` build, never for commits between releases.
- **Newer version available:** a small sage dot on the version row and the sidebar version; the row's sub says
  "0.2.0 is out". It links to the release notes. No sheet, no toast, no notification.

## Seen version (server-side)

- `setting` key `seen_version` (no migration: key/value table). `GET /api/about` (session):
  `{ version, commit, commits_since, seen_version, latest: { version, url, checked_at } | null }`.
  `POST /api/about/seen` sets `seen_version` to the running version (on `NOT_LOGGED`: it's UI state, not a change).
- **Brand-new installs never see the sheet:** at startup, if `seen_version` is unset and the activity log is empty,
  it is set to the running version. An existing install upgrading to its first release (prod → 0.1.0) has it unset,
  so it sees the current release's notes once.

## Release check

- Settings field `release_check: boolean`, **default off** until the repo is public (then flip the default;
  one line). Toggling it is an ordinary `settings.update` in the activity log.
- When on: the notify scheduler asks `https://api.github.com/repos/<repo>/releases/latest` at most once a day
  (and right after it's switched on), 10 s timeout, no token. `<repo>` is `RELEASE_REPO` (default the project's
  GitHub repo). It stores `{ version, url, checked_at }` under `setting` key `latest_release`. Any error (offline,
  404 while private, rate limit) is logged at debug and leaves the stored value as it was. Nothing else is sent.
- The dot shows only when `latest.version` is newer (semver) than the running version. Switched off, `/api/about` reports
  `latest: null`, so nothing an earlier check found stays on screen.

## Left to the builder

Exact strings, the sheet's layout within the kit, where the scheduler hook sits, the semver compare helper,
how `release.sh` extracts the section for `gh release create`.
