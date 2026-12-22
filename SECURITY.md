# Security

Rhizel is meant for a living space where water safety and privacy come first.

## Threat model

Rhizel is a single-user, LAN-only app meant to run behind your own TLS-terminating reverse proxy (with remote access over your own VPN). The home network itself is treated as untrusted: another compromised device on the LAN shouldn't be able to flood the home or hurt the plants beyond what the hardware allows.

How that's enforced (details in [Server Spec §8](docs/spec/04-server.md#8-security) and [Water Safety](docs/spec/06-water-safety.md)):

- **Safety stays local.** Anything that moves water enforces hard caps and wired leak interlocks on the node and the safety bus. Wi-Fi, MQTT, and the server can't override a trip or raise a cap remotely.
- **Auth and keys.** One password stored as an argon2 hash behind signed `HttpOnly` session cookies and rate-limited login. Changing it signs out every other session; a forgotten one is replaced with a one-time code printed on the host (15 minutes, five tries). Assistant keys (`/mcp`) are scoped, revocable, stored as SHA-256 hashes, and reject cross-origin requests. A photo an assistant attaches goes over a one-time upload link (10 minutes, one photo, dropped when its key is revoked). Keys also open the simulator API (`/api/dev/`, `dev` scope) and the live event stream `/api/events` (`api` scope, not creatable yet; the app itself uses the session cookie).
- **Nodes and the broker.** Nodes talk plain MQTT (no TLS yet) to the bundled Mosquitto broker, which should be published only on the nodes' own network (`MQTT_BIND_ADDR`; loopback by default). Every node has its own login and can write only its own topics (Mosquitto dynamic security), the server has a separate admin login, and anonymous access is off. The server checks every message against the protocol schemas and size limits.
- **Activity log.** Every change is written to an add-only log showing who made it (you, a named assistant key, or an automation).
- **Minimal container.** The server runs as a non-root user in a distroless image with no shell. Dependencies and base images are tracked with Dependabot and checked in CI (`pnpm audit --audit-level=high`).

Direct internet exposure and multi-user accounts are out of scope for now.

## Reporting a vulnerability

Please don't open a public issue for security bugs.

- Use GitHub's private vulnerability reporting (**Security › Advisories › Report a vulnerability**), or email contact@rhizel.app.
- Include what's affected (server, web app, `/mcp`, MQTT broker or node protocol, Docker setup, or hardware/safety design) and steps to reproduce.
