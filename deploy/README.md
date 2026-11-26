# Deploying Rhizel

The app is two containers: `db` (Postgres with TimescaleDB) and `server` (the API plus the built web app). It serves plain HTTP and expects a **TLS-terminating reverse proxy** in front of it. Budget: about 1.5 GB RAM in total. An idle stack uses well under 200 MB.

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
| `PUBLIC_BASE_URL` | The HTTPS address you open the app at, through the proxy. |
| `TRUST_PROXY` | `true` when a reverse proxy is in front of the app (the normal setup). |
| `TZ` | Your timezone, e.g. `Europe/Berlin`. It is only the default; Settings can change it. |

To make the password hash, run one of these. The first works before anything is built; the second uses the image:

```sh
# from the repo root, with Node 22 + pnpm (mise install)
read -s PW && echo -n "$PW" | pnpm -F @rhizel/server hash-password

# or with the image, once it is built
read -s PW && echo -n "$PW" | docker compose run --rm -T server server/dist/scripts/hash-password.js
```

Then start it:

```sh
docker compose up -d --build
curl -fsS localhost:8080/api/health    # → {"ok":true}
```

On start the server runs any new database migrations and syncs the built-in species. Then open `PUBLIC_BASE_URL` and log in.

After changing `.env`, run `docker compose up -d` again (with the same `--profile` flags): it recreates the containers
whose settings changed. `docker compose restart` keeps the old environment.

## Behind the reverse proxy

Point the proxy at the app and make sure it:

- forwards `X-Forwarded-Proto` (and `X-Forwarded-For`). With `TRUST_PROXY=true` the app uses it to mark the session cookie `Secure`;
- allows WebSocket upgrades on the app's host (live updates arrive later, with sensor nodes);
- passes `/mcp` through like the rest, **without buffering responses**: assistants (Claude Code) talk to the built-in MCP endpoint there, and its answers can stream as server-sent events. Pass the `Authorization` and `Mcp-Session-Id` headers through unchanged.

To connect an assistant, make a key in **Settings › Assistants**; it shows the ready `claude mcp add` command with this server's address.

The app never trusts proxy headers for **login**: identity always comes from its own session cookie. That means an identity-aware proxy can be added in front later without changing anything.

**The proxy must be the only way in.** Otherwise anyone who can reach the app's port can talk plain HTTP to it and skip TLS. Pick one setup:

1. **Loopback (default).** The proxy runs on the same host and talks to `127.0.0.1:8080`. Nothing else can reach that port.
2. **Shared Docker network.** The proxy runs in Docker on the same host. Delete the `ports:` section of `server` in `docker-compose.yml`, attach the proxy and `server` to one Docker network, and point the proxy at `http://server:8080`. No port is published at all.
3. **LAN IP + firewall.** The proxy runs on another host or VM. Set `BIND_ADDR=<this host's LAN IP>` in `.env`, then firewall the port so only the proxy's address can connect.

If port 8080 is already taken on the host, set `HOST_PORT` in `.env`. The app inside the container keeps using 8080.

## Notifications

Everything is set up in the app under **Settings › Notifications**. Each destination has **Send test** and shows its last result.

**Web push** is built in. Open the app on each phone or computer that should get notifications and tap **This device**. It needs HTTPS (`PUBLIC_BASE_URL` must be `https://…`); on an iPhone, add the app to the home screen first. Android shows **Done** and **Snooze** buttons on the digest.

**Other services go through Apprise** (Gotify, Discord, ntfy, Telegram, email and 100+ more). It is an optional container with no published port:

1. Set `APPRISE_URL=http://apprise:8000` in `.env`.
2. Start it: `docker compose --profile apprise up -d`. This also recreates `server` with the new `.env`.
3. In Settings › Notifications › Services, tap **Add** and paste an Apprise link, for example:
   - Gotify: `gotifys://gotify.example.org/<app token>` (`gotify://` without TLS)
   - Discord: `discord://<webhook id>/<webhook token>` (the two parts of the webhook URL)
   - ntfy: `ntfys://ntfy.sh/<topic>`
   - Telegram: `tgram://<bot token>/<chat id>`

   The [Apprise wiki](https://github.com/caronc/apprise/wiki) lists every service. Links are stored in the database, never shown again and left out of exports.

Each device and service chooses what it **receives**: the daily digest, alerts (with sensor nodes, later), or everything.

**Heartbeat.** Under Heartbeat, paste a link the server should call every few minutes, such as a healthchecks.io check (`https://hc-ping.com/<uuid>`) or an Uptime Kuma push monitor. If the calls stop (server, host or network down), that service alerts you through its own channels. An optional fail link (e.g. `https://hc-ping.com/<uuid>/fail`) is called once when a digest couldn't be sent anywhere. More options set the timeout, retries and the wait between retries.

## Backups

Rhizel backs itself up every night: one `rhizel-YYYYMMDD-HHMM.tar.gz` with all your data and photos, written to the
`backups` volume (`/data/backups` in the container). Settings › Data shows the last result, sets the time and how
many to keep (14 by default), makes one now, and downloads any of them. A backup that fails sends an alert to your
notification channels. Notification links, push keys and assistant keys are never in a backup.

Put the folder on another disk with a bind mount instead of the volume, e.g. `- /mnt/backup/rhizel:/data/backups`
(the folder must exist and belong to uid 1000; the app never creates it). Copy it off the host as well.

### Restoring in the app

Start a fresh Rhizel (same or newer version), log in, open Settings › Data and choose the backup file, or pick one
already in the backup folder. A restore only runs on an empty Rhizel, takes all or nothing, and lists what to set up
again (notification channels, push on each phone, the heartbeat link, assistant keys). A backup from an older
version is brought up to date on the way in; one from a newer version is refused.

### Database dumps (fallback)

`backup.sh` writes a database dump (`pg_dump`, custom format) and a tar of the photos volume to `./backups`, and keeps the newest 14 of each. The stack must be running. Run it nightly from cron:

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
docker run --rm -i -v rhizel_photos:/data/photos busybox sh -c 'rm -rf /data/photos/* && tar xzf - -C /data/photos && chown -R 1000:1000 /data/photos' < backups/photos-YYYYMMDD-HHMM.tar.gz
```

The server image has no shell or `tar`, so the photo steps use a throwaway `busybox` container on the `photos` volume.

## Upgrading

```sh
git pull
docker compose build && docker compose up -d
```

Migrations run automatically on start. Take a backup first.

## Nodes

Rhizel's nodes (ESP32 boards with sensors) talk to the app through an MQTT broker, Mosquitto, which is an optional
part of this stack. Without it the app works as before, and Settings › Nodes says the broker isn't set up.

1. In `.env`, set `MQTT_ADMIN_PASSWORD` (`openssl rand -base64 32 | tr -d '/+='`), `MQTT_URL=mqtt://mosquitto:1883`,
   and `NODE_MQTT_HOST` / `MQTT_BIND_ADDR` to this host's address on the network your nodes use.
2. Start it: `docker compose --profile nodes up -d`. This also recreates `server` with the new `.env`.

**Keep the broker off your main network.** Put the nodes on their own network (a VLAN or a separate Wi-Fi) and
publish port 1883 only there (`MQTT_BIND_ADDR`). The broker has no TLS; every node has its own login and can write
only its own topics, so one node can never pose as another.

**Adding a node.** In the app: Settings › Nodes › **Add a node**. On Android (Chrome) or a computer, the app finds a
node in setup mode over Bluetooth (or USB), sends it your Wi-Fi and its login, and it shows up ready to attach. On
other phones it shows a **setup code** to paste into the node's setup page. Without the app (for example while
it's down), make a login from this folder: `./add-node.sh rz-unit-a1b2c3` (and `./remove-node.sh` to delete one).

Logins live in the broker's own volume (`mosquitto-data`), not in the app's backups: after moving to a new broker,
make a new password for each node (the app marks them "No login on the broker").

## What runs where

| | |
|---|---|
| `db` | `timescale/timescaledb` (the tag is pinned in `docker-compose.yml` and in `server/test/image.ts`, keep them the same), volume `db-data`, `shared_buffers=256MB`, 768 MB limit |
| `server` | Node 22, runs as the non-root `node` user, volume `photos` at `/data/photos`, 512 MB limit, health check on `/api/health` |
| `apprise` | optional (`--profile apprise`), `caronc/apprise` (tag pinned in `docker-compose.yml`), internal only, 256 MB limit with one worker (`APPRISE_WORKER_COUNT`); stateless — the links live in the app's database |
| `mosquitto` | optional (`--profile nodes`), `eclipse-mosquitto` (tag pinned in `docker-compose.yml` and `server/test/image.ts`, keep them the same), dynamic security plugin for logins, volume `mosquitto-data`, port 1883 on `MQTT_BIND_ADDR`, 64 MB limit |
