# Backup and restore in the app (MI)

> **Status:** Built · 2026-11-25 · milestone MI · Historical record: code and docs/spec are the source of truth.

As built, restoring takes two steps: `POST /api/restore/preview` takes the upload (or `{ file }`) and returns the
manifest and an upload id, then `POST /api/restore` restores it; uploads expire, and `GET /api/backups/:file`
downloads a stored backup.

## Why

Today a Rhizel can be exported (`GET /api/export.json`, tables only, no photos) and backed up by a cron script
(`deploy/backup.sh`: `pg_dump` + a tar of the photos volume), but nothing in the app can bring a Rhizel back.
Restoring means a dozen `docker compose` / `pg_restore` lines and TimescaleDB's pre/post-restore calls. A grower
who loses a disk should be able to start a fresh Rhizel, hand it one file, and have everything back, and should
never have to remember to make that file.

**Goals:** one backup file holding everything the grower made (data and photos); the server makes one every day on
its own and keeps the newest N; Settings shows when the last one ran and whether it worked; a failure notifies;
an empty Rhizel restores from a backup (uploaded, or one already in the backup folder) and says what came in and
what has to be set up again; a round trip loses nothing.
**Non-goals:** merging a backup into a Rhizel that already has data; partial restores (one plant, one room);
off-site upload (S3, WebDAV); encrypting backups; backing up secrets.
**Anti-goals:** a restore that half-succeeds and leaves a mixed database; backups that fail quietly; a setting in
the UI that lets anyone write files to any path on the server; a backup the app can't restore.

## Approaches considered

- **(picked) One archive format for everything.** `rhizel-<stamp>.tar.gz` with a manifest, the data as JSON and
  the photos. The "download a backup" button, the automatic backups and restore all use the same file, so every
  backup the server keeps is one the app is known to restore. Cost: each backup holds all photos again (fine at
  home scale; keep N bounds the space).
- Rejected: `pg_dump` from the app. The image is distroless and has no Postgres client; adding one grows the
  image, and an in-app restore would have to drive TimescaleDB's pre/post-restore steps, which is fragile. It also
  ties a backup to the exact Postgres/Timescale versions. `deploy/backup.sh` stays as the fallback for exactly
  this kind of byte-level copy.

## The backup file

`rhizel-YYYYMMDD-HHMM.tar.gz` (time in the Settings timezone), a gzipped tar with:

- `rhizel-backup.json` first: `{ app: "rhizel", format: 1, version, commit, migration, created_at, counts,
  missing_photos }`. `version` is the build version (`"dev"` on dev builds; accepted on import). `migration` is the
  index of the newest applied migration in `drizzle/meta/_journal.json` (e.g. `12` for `0012_batch-first-sprout`); this, not `version`, decides
  whether a backup can be restored. `counts` is rows per table and the photo file count. `missing_photos` lists
  files a photo row points at that weren't on disk (the backup still succeeds; restore reports them).
- `data.json`: `{ tables: { <table>: rows[] } }` with database column names, every table the export has plus what
  the export leaves out for readability but a restore needs: **soft-deleted journal entries** (they can still be
  restored in the app) and the **stored** `setting` rows rather than the effective values.
- `photos/<file>` for every `photo.file` and `photo.thumb`, at the same relative path as under the photos root.

**Never in a backup (same rule as the export):** access keys (`access_key`), notification targets and their URLs
(`notify_target`), push devices and the VAPID keys, `notify_log`, sessions, and any setting row that holds a
secret (e.g. the heartbeat URL). A restore lists these as "set up again".

The JSON export (`/api/export.json`) and the CSVs stay as they are: they are for reading, the archive is for
restoring.

## Making a backup

- One function streams the archive (tar + gzip, no temp copy of the photos) to any writable stream. Rows are read
  in one `REPEATABLE READ` transaction so the data is consistent; photos are read after (a photo deleted in between
  is recorded in `missing_photos`).
- **Download:** `GET /api/backup` streams a fresh archive to the browser (session only, like the export).
- **Automatic:** the scheduler tick (`server/src/notify/scheduler.ts`) runs a backup in the background (the
  heartbeat / release-check pattern) once a day at `backup_time` in the Settings timezone, if it hasn't run today.
  It writes `.rhizel-<stamp>.tar.gz.tmp` in the backup folder, renames it when complete, then deletes the oldest
  `rhizel-*.tar.gz` beyond `backup_keep` (only files matching that name; a failed run never deletes anything).
- **Back up now:** `POST /api/backups` runs the same job immediately (refused with 409 while one is running).
- **Folder:** `BACKUP_DIR` env, default `/data/backups`. It is **not** settable in the UI (anti-goal), only shown.
  The app never creates the folder itself: if it's missing or not writable, the backup fails with a plain reason
  ("The backup folder /data/backups doesn't exist. Mount a volume there."). `deploy/docker-compose.yml` gains a
  `backups:/data/backups` volume and the Dockerfile creates `/data/backups` owned by the app user, so a stock
  install works; `deploy/README.md` "Backups" says how to put the folder on another disk.
- **Settings:** `backup_time` (`HH:MM` or `null` = off, default `"03:30"`) and `backup_keep` (1–90, default 14),
  in `SettingsSchema`. The last result is stored as setting key `last_backup`:
  `{ at, ok, file?, bytes?, error? }`.
- **Failure:** a notification through `dispatch` ("Last night's backup failed: <reason>"), at most one per day,
  following quiet hours like the digest. A failure is also logged.
- **Activity:** `backup.create` (who: the grower for download / back up now, system for the automatic one; with
  file name, size, counts) and `backup.restore`. Both added to `ACTIVITY_ACTIONS` and
  `server/test/activity-coverage.test.ts`. A plain download is logged too (it is a full copy of the data leaving).

## Restoring

- **Only into an empty Rhizel.** Empty means no grower data: no rows in rooms, racks, systems, reservoirs, sites,
  vessels, batches, plants, journal, photos, maintenance, readings, care rules or tasks, and no species except
  `source = 'builtin'` ones (the startup sync adds those to every install). Settings, channels, keys, push devices
  and activity don't count, so a grower who set up notifications before restoring can still restore. On a Rhizel
  with data the restore routes answer 409 and the UI explains why. *(Builder check; designer's call.)*
- **Species:** the backup's species rows are upserted by id (the backup wins: it may hold edits to a builtin
  species); builtin species not in the backup stay. *(Designer's call.)*
- **Settings:** the backup's grower preferences (`SettingsSchema` keys: timezone, digest, quiet hours, escalation,
  release check, backup time and keep) overwrite this Rhizel's. Instance state is never in a backup and stays as it
  is here: `vapid`, `heartbeat`, `seen_version`, `latest_release`, `last_backup`. The backup stores an explicit
  allow-list of setting keys, not "everything but secrets", so a new secret key can't leak in by default.
  *(Designer's call.)*
- **Activity:** the backup's entries are inserted alongside this Rhizel's own (ids are UUIDs, no clash).
- **Two sources:** upload a file (`POST /api/restore`, multipart, streamed to a temp file in the backup folder, cap
  from `RESTORE_MAX_BYTES`, default 10 GB), or pick one of the backups listed from the folder
  (`POST /api/restore { file }`, name must match `rhizel-*.tar.gz` in `BACKUP_DIR`, no paths).
- **Checks before writing anything:** it's a gzipped tar with `rhizel-backup.json` first; `app` is `rhizel`;
  `format` is 1; the backup's `migration` is **not newer** than this Rhizel's (newer → "This backup was made by a
  newer Rhizel (0.4.0). Update this one first.").
- **Older backups go through the real migrations.** The common disaster case is a fresh install of the newest image
  and a backup from an older one, and later migrations may rewrite data, not just add columns. So, inside the one
  restore transaction (Postgres DDL is transactional): keep this Rhizel's local-only rows (instance settings,
  channels, keys, push devices, activity) in memory, drop the app's tables, apply migrations `0000…N` (N = the
  backup's), insert the backup's rows, apply migrations `N+1…latest`, then put the local-only rows back. The
  migrations are already required to be safe on a populated database, so they are the data fixups. A backup at the
  same migration skips the drop/replay and just inserts. The migration number comes from
  `drizzle/meta/_journal.json` (index of the newest applied entry). *(Builder check; designer's call.)*
- **Nothing else writes while a restore runs.** The server sets an in-process "restoring" flag: every other write
  route (REST and MCP) answers 503 "Restoring a backup, try again in a minute", the scheduler tick skips, and only
  one restore or backup runs at a time. The empty check is repeated inside the transaction.
  *(Builder check; designer's call.)*
- **All or nothing:** photos are extracted into a temp folder under the photos root, then all rows are inserted in
  one transaction in dependency order (the `EXPORT_TABLES` order, settings last; `activity` inserts only, its
  add-only trigger allows that). Only after the commit are the photos moved into place. On any error the
  transaction rolls back and the temp folder is removed: the Rhizel is exactly as empty as before.
- **Report:** the response (and the `backup.restore` activity entry) gives counts per kind (rooms, plants, photos,
  journal entries, …), photos the backup said were missing, and the "set up again" list: notification channels,
  push on each phone, assistant keys, the heartbeat URL. The UI shows it as a calm summary page with links to those
  Settings pages.
- After a restore `seen_version` is left as on this instance (the grower doesn't get "What's new" for an old
  version).

## Screens (mockups before building)

Settings › Data (today's Export page, renamed "Data") gets two groups above the downloads:

- **Backups:** status row ("Last backup today 03:30 · 48 MB" or "Last backup failed: <reason>" in the warning
  colour), the time (or Off) and how many to keep, the folder shown read-only, "Back up now", and the list of
  backups in the folder (date, size) each with download. A "Download a backup" row for a one-off copy.
- **Restore:** on an empty Rhizel, "Restore from a backup" (upload, or pick from the list) → confirm sheet with the
  manifest (made on, version, counts) → progress → the report. On a Rhizel with data, one muted line: "Restoring
  works on an empty Rhizel."
- Today's empty state on a fresh install gets one plain link: "Restoring from a backup? Settings › Data".

## Tests

- Round trip: seed a database with every table filled (incl. a soft-deleted journal entry, photos with real
  files, activity), back up, restore into a fresh database and an empty photos folder, compare every table row by
  row and every file byte by byte (`server/test/helpers.ts` gives a fresh database per test file).
- Older backup: a backup made at an earlier migration (built in the test by restoring into a database migrated only
  to N) restores into the latest schema with the later migrations' backfills applied.
- Builtin species and pre-set notification channels don't block a restore; local channels/keys survive it.
- Refusals: non-empty instance, newer migration, unknown column, bad archive, truncated archive, path traversal in
  tar entries (`../`, absolute paths) and in `{ file }`; a failing insert rolls back and leaves no photo files.
- Scheduler: runs once at `backup_time`, not twice in a day, keep N prunes only `rhizel-*.tar.gz`, a missing
  folder fails with the reason, notifies once, stores `last_backup`.
- Secrets never appear in the archive (scan `data.json` for the seeded key hash, channel URL, VAPID key).
- Web: Data page states (last ok / failed / off, empty vs non-empty restore), the confirm sheet and the report.

## Left to the builder

The tar/gzip library (`tar-stream` + `node:zlib` is enough), how "empty" is queried, the exact secret-setting list
(take it from `server/src/settings/service.ts` and the notify module), wording, and the upload progress UI.
