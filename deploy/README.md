# Deploying Rhizel

The app is two containers, `db` (Postgres with TimescaleDB) and `server` (the API plus the built web app), plus two optional ones: `apprise` for notifications and `mosquitto` for sensor nodes. It serves plain HTTP and expects a **TLS-terminating reverse proxy** in front of it. The image is published for `linux/amd64` and `linux/arm64`. Budget: about 1.6 GB RAM in total with every option. An idle stack uses well under 200 MB.

## First run

On the Docker host, in this folder:

```sh
cp .env.example .env
```

Fill in `.env`:

| Variable | How to fill it in |
|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -base64 32 \| tr -d '/+='` |
| `SESSION_SECRET` | `openssl rand -base64 48` |
| `APP_PASSWORD_HASH` | See below. Keep the single quotes: the hash contains `$` signs. |
| `PUBLIC_BASE_URL` | The HTTPS address you open the app at, through the proxy, with no path (the app is served at `/`). Links in notifications and an assistant's photo upload links use it, so it must also be reachable from the computer the assistant runs on. |
| `TRUST_PROXY` | `true` when a reverse proxy is in front of the app (the normal setup). |
| `TZ` | Your timezone, e.g. `Europe/Berlin`. It is only the default; Settings can change it. |

If you'll use the optional parts, list them in `.env` once, e.g. `COMPOSE_PROFILES=apprise,nodes`, so every
`docker compose` command (start, upgrade, `pull`) includes them.

### Pick the image

- **Published image (recommended).** CI publishes `ghcr.io/tymec/rhizel`: every release tag gives `:X.Y.Z` and `:X.Y`
  (the newest patch of that minor); every push to `main` gives `:latest`, and every build also gets `:sha-<commit>`. Set `RHIZEL_TAG` in `.env`
  to a minor version, e.g. `RHIZEL_TAG=0.4`, to pin released builds so upgrades are a `pull` and never jump a minor by surprise. Without it
  the compose file uses `:latest`, which tracks unreleased `main`. While the repository is private, pulling needs a login first:
  `docker login ghcr.io` with a GitHub token that can read packages.
- **Build from source.** `docker compose build` builds the image from this clone under the same name. Pass the
  version, or the app reports "dev" and the update notice can't compare versions:

  ```sh
  RHIZEL_DESCRIBE=$(git describe --tags --long --always --match 'v[0-9]*') RHIZEL_COMMIT=$(git rev-parse --short HEAD) \
    docker compose build
  ```

  Set those two in the shell, not in `.env` (the server would read the stale values at runtime). Don't run
  `docker compose pull` afterwards: it replaces your build with the published image.

### Make the password hash

Run one of these:

```sh
# from the repo root, with Node 22 + pnpm (`mise install && pnpm install` first)
read -s PW && echo -n "$PW" | pnpm -F @rhizel/server hash-password

# or with the image (after `docker compose pull` or `docker compose build`; POSTGRES_PASSWORD must be set)
read -s PW && echo -n "$PW" | docker compose run --rm --no-deps -T server server/dist/scripts/hash-password.js
```

This is only the first password: you log in with it until you set one in the app.

### Change or recover the password

Change it in the app: **Settings › Password**. Every other device is signed out at once; assistant keys keep working.
From then on `APP_PASSWORD_HASH` no longer opens anything, and changing it does nothing.

Forgot it? On the computer that runs Rhizel, print a recovery code:

```sh
docker compose exec server /nodejs/bin/node server/dist/scripts/recovery-code.js
```

Then choose **Forgot password?** on the login page and type the code with a new password. A code works once, for
15 minutes, and stops after five wrong tries; a new code replaces the old one.

The password stays with this Rhizel: it is not in the app's backups or exports. A backup restored on a new install
keeps the password of that install. A database dump (`deploy/backup.sh`) does hold its hash, so keep dumps private.

### Start it

```sh
docker compose up -d
curl -fsS localhost:8080/api/health    # → {"ok":true,"mqtt":"off"}
```

Use your `HOST_PORT` if you changed it; with no published port (behind the proxy's network), `docker compose ps`
shows `server` as healthy. `mqtt` says whether the broker is `off` (not set up), `connected` or `down`;
it's informational and never fails the health check. On start the server runs any new database migrations and syncs
the built-in species. Then open `PUBLIC_BASE_URL` and log in.

After changing `.env`, run `docker compose up -d` again (with the same `--profile` flags): it recreates the containers
whose settings changed. `docker compose restart` keeps the old environment.

## Behind the reverse proxy

Point the proxy at the app and make sure it:

- forwards `X-Forwarded-Proto` (and `X-Forwarded-For`). With `TRUST_PROXY=true` the app uses it to mark the session cookie `Secure`;
- passes `/mcp` through like the rest, **without buffering responses**: assistants (Claude Code) talk to the built-in MCP endpoint there, and its answers can stream as server-sent events. Pass the `Authorization` and `Mcp-Session-Id` headers through unchanged;
- passes `/api/events` **without buffering** and with a read (idle) timeout above 30 s: it's the app's live-update stream (server-sent events, a keep-alive every 25 s). Nginx honours the `X-Accel-Buffering: no` the app sends. Serve the app over HTTP/2 if you can: over HTTP/1.1 every open tab holds one of the browser's few connections. If the stream can't get through, the app still works and refreshes every 5 s;
- passes `/api/equipment/<id>/camera/stream` (a camera's live video) **without buffering** too. The app sends `X-Accel-Buffering: no` there as well;
- allows large request bodies (nginx's default is 1 MB): a little over 25 MB (e.g. 30 MB) for photos on `/api/` and on `/mcp/photos/…` (an assistant's photo uploads), and up to `RESTORE_MAX_BYTES` (10 GiB by default) for `/api/restore`, with a long read timeout there so a big restore isn't cut off.

To connect an assistant, turn on **Assistants** in **Settings › Extras** (off on a new install), then make a key in **Settings › Assistants**; it shows the ready `claude mcp add` command with this server's address.

The app never trusts proxy headers for **login**: identity always comes from its own session cookie. That means an identity-aware proxy can be added in front later without changing anything.

**The proxy must be the only way in.** Otherwise anyone who can reach the app's port can talk plain HTTP to it and skip TLS. Pick one setup:

1. **Loopback (default).** The proxy runs on the same host and talks to `127.0.0.1:8080`. Nothing else can reach that port.
2. **Shared Docker network.** The proxy runs in Docker on the same host. Delete the `ports:` section of `server` in `docker-compose.yml`, attach the proxy and `server` to one Docker network, and point the proxy at `http://server:8080`. No port is published at all.
3. **LAN IP + firewall.** The proxy runs on another host or VM. Set `BIND_ADDR=<this host's LAN IP>` in `.env`, then firewall the port so only the proxy's address can connect.

If port 8080 is already taken on the host, set `HOST_PORT` in `.env`. The app inside the container keeps using 8080.

## Notifications

Everything is set up in the app under **Settings › Notifications**. Each destination has a test per category and shows its last result.

**Web push** is built in. Open the app on each phone or computer that should get notifications and tap **This device**. It needs HTTPS (`PUBLIC_BASE_URL` must be `https://…`); on an iPhone, add the app to the home screen first. Android shows **Done** and **Snooze** buttons on a digest about one task.

**Other services go through Apprise** (Gotify, Discord, ntfy, Telegram, email and 100+ more). It is an optional container with no published port:

1. Set `APPRISE_URL=http://apprise:8000` in `.env`.
2. Start it: `docker compose --profile apprise up -d`. This also recreates `server` with the new `.env`.
3. In Settings › Notifications › Services, tap **Add** and paste an Apprise link, for example:
   - Gotify: `gotifys://gotify.example.org/<app token>` (`gotify://` without TLS)
   - Discord: `discord://<webhook id>/<webhook token>` (the two parts of the webhook URL)
   - ntfy: `ntfys://ntfy.sh/<topic>`
   - Telegram: `tgram://<bot token>/<chat id>`

   The [Apprise wiki](https://github.com/caronc/apprise/wiki) lists every service. Links are stored in the database, never shown again and left out of exports.

Each device and service chooses what it **receives**, by category:

- **Digest:** the daily list of what's due.
- **Urgent:** critical sensor alerts, low water included. Ignores quiet hours and repeats every 30 min until you tap **Got it**.
- **Warnings:** sensor values off target, and a failed backup. Held during quiet hours, sent once after if still open.
- **Node health:** a node offline, a battery low, a sensor gone quiet, a water level sensor in fault, the broker unreachable for 5 min. Held like Warnings.
- **Sensor tasks:** pH and EC tasks a node's values make, and watering or top-ups a pot node asks for. Off by default.
- **Everything**, which includes categories added later.

Test systems and simulated nodes stay silent unless Settings › Developer › **Notify for test systems** is on.

**Heartbeat.** Under Heartbeat, paste a link the server should call every few minutes, such as a healthchecks.io check (`https://hc-ping.com/<uuid>`) or an Uptime Kuma push monitor. If the calls stop (server, host or network down), that service alerts you through its own channels. An optional fail link (e.g. `https://hc-ping.com/<uuid>/fail`) is called once when a digest couldn't be sent anywhere. More options set the timeout, retries and the wait between retries.

## Backups

Use the in-app backups: they hold all your data and photos, and a newer Rhizel can restore them. `backup.sh` (below) is an optional
byte-level copy that only restores into the same Postgres/TimescaleDB versions. Neither covers the broker's
`mosquitto-data` volume (node logins; see Nodes).

Rhizel backs itself up every night: one `rhizel-YYYYMMDD-HHMM.tar.gz` with all your data and photos, written to the
`backups` volume (`/data/backups` in the container). Every archive holds all the photos again, so plan disk space for
(photos + database) × the number kept. Settings › Backups shows the last result, sets the time and how
many to keep (14 by default), makes one now, and downloads any of them. A backup that fails sends a Warnings notice to your
notification channels. Notification links, push keys and assistant keys are never in a backup.

Put the folder on another disk with a bind mount instead of the volume, e.g. `- /mnt/backup/rhizel:/data/backups`
(the folder must exist and belong to uid 1000; the app never creates it). Copy it off the host as well. The same goes
for any bind mount instead of a named volume: `photos` and `backups` belong to uid 1000, `mosquitto-data` to uid
1883 (the broker's user); the database image sets its own up on first start. Keep the app's backup folder apart from
`backup.sh`'s `./backups`: each cleans up the other's temporary files.

### Restoring in the app

Start a fresh Rhizel (same or newer version), log in, open Settings › Backups and choose the backup file, or pick one
already in the backup folder. A restore only runs on an empty Rhizel, takes all or nothing, and lists what to set up
again (notification channels, push on each phone, the heartbeat link, assistant keys). A backup from an older
version is brought up to date on the way in; one from a newer version is refused.

### Database dumps (fallback)

`backup.sh` writes a database dump (`pg_dump`, custom format) and a tar of the photos volume to `./backups`, and keeps the newest 14 of each. The stack must be running. Run it by hand with `./backup.sh`, or nightly from cron:

```cron
15 3 * * *  /path/to/rhizel/deploy/backup.sh >> /path/to/rhizel/deploy/backups/backup.log 2>&1
```

`pg_dump` prints a warning about circular foreign keys in TimescaleDB's own catalog tables. That warning is expected. Copy `backups/` off the host as well, e.g. with your usual file backup.

### Restoring a dump

The database:

```sh
docker compose stop server
docker compose exec -T db psql -U rhizel -d postgres -c "DROP DATABASE rhizel" -c "CREATE DATABASE rhizel"
docker compose exec -T db psql -U rhizel -d rhizel -c "CREATE EXTENSION IF NOT EXISTS timescaledb" -c "SELECT timescaledb_pre_restore()"
docker compose exec -T db pg_restore -U rhizel -d rhizel --no-owner < backups/rhizel-YYYYMMDD-HHMM.dump
docker compose exec -T db psql -U rhizel -d rhizel -c "SELECT timescaledb_post_restore()"
docker compose start server
```

The photos:

```sh
docker run --rm -i -v rhizel_photos:/data/photos busybox:1.37 sh -c 'rm -rf /data/photos/* && tar xzf - -C /data/photos && chown -R 1000:1000 /data/photos' < backups/photos-YYYYMMDD-HHMM.tar.gz
```

The server image has no shell or `tar`, so the photo steps use a throwaway `busybox` container on the `photos` volume.
If your photos are on a bind mount instead, tar that folder (in `backup.sh` too).

## Upgrading

1. **Read the release's changelog** (Settings › About or the GitHub release) for behaviour changes, then **back up:**
   Settings › Backups › **Back up now**, and download it (or `./backup.sh`).
2. **Get the new image:** `git pull` in the clone first (it brings new image pins for `db`, `apprise` and `mosquitto`
   and broker config changes). Then `docker compose pull` for the published image (a new minor: change `RHIZEL_TAG`
   first), or the `docker compose build` command above for a source build.
3. **Start it:** `docker compose up -d`. Migrations run automatically on start.
4. **Check it:** `curl -fsS localhost:8080/api/health` and `docker compose logs --tail 30 server` (migration output,
   errors).
5. **After a `db` image change**, update the TimescaleDB extension in the database:
   `docker compose exec db psql -X -U rhizel -d rhizel -c "ALTER EXTENSION timescaledb UPDATE"`, then
   `docker compose restart server` so it reconnects to the updated extension. The `-pg16` part of the tag never
   changes in place: a new Postgres major needs a backup and a restore into a fresh database.

**Rolling back.** Migrations only go forward, so an older image may not run on a database a newer one migrated. Set
`RHIZEL_TAG` back (on `:latest`, pin the previous `:sha-<commit>`; or rebuild the older commit) and restore the backup
from step 1. A restore needs an empty Rhizel: `docker compose down`, `docker volume rm rhizel_db-data rhizel_photos`,
`docker compose up -d`, log in and restore it from Settings › Backups. Or restore the dump instead (above).

**Update notice.** Settings › About shows the running version and the changelog. Switch on **Check for new versions**
there to see when a newer release is out: at most once a day, the server asks GitHub's public API for the latest
release of `RELEASE_REPO` (this project by default; set it to `owner/repo` for a fork). Nothing else is sent, and it's
off by default. While the repository is private it finds nothing.

## Nodes

Rhizel's nodes (ESP32 boards with sensors) talk to the app through an MQTT broker, Mosquitto, which is an optional
part of this stack. Nodes are off on a new install: turn on **Sensor nodes** in Settings › Extras first. Without the broker the app works as before, and Settings › Nodes says the broker isn't set up.

1. In `.env`, set `MQTT_ADMIN_PASSWORD` (`openssl rand -base64 32 | tr -d '/+='`), `MQTT_URL=mqtt://mosquitto:1883`,
   and `NODE_MQTT_HOST` / `MQTT_BIND_ADDR` to this host's address on the network your nodes use. To publish the
   broker on another host port, set `MQTT_HOST_PORT` and the same value in `NODE_MQTT_PORT` (what paired nodes are
   told).
2. Start it: `docker compose --profile nodes up -d`. This also recreates `server` with the new `.env`. Right after start, `/api/health` can briefly report `"mqtt":"down"` while Mosquitto comes up; the server reconnects automatically.

**Keep the broker off your main network.** Put the nodes on their own network (a VLAN or a separate Wi-Fi) and
publish port 1883 only there (`MQTT_BIND_ADDR`). The broker has no TLS; every node has its own login and can write
only its own topics, so one node can never pose as another.

**Adding a node.** In the app: Settings › Extras › Sensor nodes (turn it on), then Settings › Nodes › **Add a node**. On Android (Chrome) or a computer, the app finds a
node in setup mode over Bluetooth (or USB), sends it your Wi-Fi and its login, and it shows up ready to attach. On
other phones it shows a **setup code** to paste into the node's setup page. Without the app (for example while
it's down), make a login from this folder: `./add-node.sh rz-unit-a1b2c3` (and `./remove-node.sh` to delete one).

Logins live in the broker's own volume (`mosquitto-data`), not in the app's backups: after moving to a new broker,
make a new password for each node (the app says they have no login on the broker).

**External devices.** With the broker running and Sensor nodes on, Settings › External devices reads other makers'
sensors and plugs from it (Zigbee2MQTT, Tasmota, Shelly, ESPHome, or Home Assistant through a bridge). Nothing else
to set up: no new `.env` values, and the server gives its own broker login the right to read device topics when
it starts. Each publisher gets its own login, made on that page, which can write and read only under its own topic
prefixes and never under `rhizel/`; its password is shown once. Publishers reach the broker the way nodes do, so put
them on the nodes' network, or bridge from a broker that already has them (a Mosquitto `connection` block on that
broker, with the login made here and `topic <prefix>/# out`). Like node logins they live in the broker's volume:
after a restore onto a new broker, give each one a new password. External values are records and warnings only: they
never count for water safety.

**Changing `MQTT_ADMIN_PASSWORD`.** The broker reads it only on its very first start, when it creates its logins.
Changing it in `.env` later only changes what the server tries, so the server can't log in (health shows
`"mqtt":"down"`, and after 5 min a Node health alert says the broker is unreachable). Change it on the broker first, then in `.env`, then `docker compose up -d`:

```sh
docker compose exec mosquitto mosquitto_ctrl -u rhizel-server -P '<old password>' dynsec setClientPassword rhizel-server '<new password>'
```

If the old password is lost: `docker compose rm -sf mosquitto` (stops and removes the container, which would otherwise
keep the volume in use), `docker volume rm rhizel_mosquitto-data`, then `docker compose --profile nodes up -d` with the
new password in `.env`, and make a new login for every node.

## What runs where

| | |
|---|---|
| `db` | `timescale/timescaledb` (the tag is pinned in `docker-compose.yml`, `server/test/image.ts` and the root `package.json` `dev:db` script; a test checks they match), volume `db-data`, `shared_buffers=256MB`, 768 MB limit |
| `server` | `ghcr.io/tymec/rhizel` (`RHIZEL_TAG`) or built from this repo; Node 22 in a distroless image, runs as uid 1000, volumes `photos` (`/data/photos`) and `backups` (`/data/backups`), 512 MB limit, health check on `/api/health` |
| `apprise` | optional (`--profile apprise`), `caronc/apprise` (tag pinned in `docker-compose.yml`), internal only, 256 MB limit with one worker (`APPRISE_WORKER_COUNT`) and no reminder scheduler (`APPRISE_REMINDER_ENABLED=false`); stateless — the links live in the app's database |
| `mosquitto` | optional (`--profile nodes`), `eclipse-mosquitto` (tag pinned in `docker-compose.yml`, `server/test/image.ts` and the root `package.json` `dev:mqtt` script; a test checks they match), dynamic security plugin for logins, volume `mosquitto-data`, port 1883 on `MQTT_BIND_ADDR` (host port `MQTT_HOST_PORT`), 64 MB limit |
