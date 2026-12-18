# Simulated nodes on any system (`RHIZEL_DEV_SIM_NODES`)

A development-only flag that lets a simulated node attach to any system, for deterministic tests and development, off by default. Never turn it on for a real instance.

Without the flag, simulated nodes (Developer mode, [04 `sim`](../spec/04-server.md)) attach only to test systems, and everything they produce is test data: left out of exports, backups and the digest, and their alerts send nothing unless Settings › Developer › notify test systems is on.

## Turning it on

Set `RHIZEL_DEV_SIM_NODES=1` (or `true`) in the server's environment and restart. `0`, `false` or unset is off; any other value stops the server with a configuration error. The server reads it once at start, through `server/src/config.ts` (`Config.devSimNodes`).

## Attaching a simulated node to a normal system

With a session, or an assistant key with the `dev` scope for the `/api/dev/` routes:

1. `PATCH /api/settings` `{"developer_mode": true}` (simulated nodes run only in Developer mode).
2. `POST /api/dev/sims` `{"kind": "unit"}` (or `pot`, `rack`, `bus_member`) → the node and its id.
3. Wait until `GET /api/nodes/:id` has connected once (its sensors are listed).
4. Either `POST /api/nodes/:id/attach` `{"system_id": "…"}` (attach only, as for a real node), or `POST /api/nodes/:id/adopt` `{"bindings": [...]}` (the full setup). The assistant's `attach_node` follows the same rule.

The app's own pickers still offer only test systems to a simulated node; use the API for a normal system.

## Simulated pot nodes

`POST /api/dev/sims` `{"kind": "pot", "pot_type": "kratky"}` makes a battery pot node for that pot type (`soil_pot`, the default and what older simulated pot nodes are, `hydroculture`, `kratky` or `water_culture`; also `pnpm sim add pot kratky`).

- **Soil pot:** moisture (drying about 8 points a day, `water` on its system wets it), soil temperature, air, light, battery.
- **Hydroculture, Kratky, water culture:** the float `level_pot` (the level drops about 6 % of the pot a day; the float reads dry below 15 % on hydroculture and 40 % on the others), water temperature (not on hydroculture), air, light, battery. A `top_up` on its system refills it.
- **Button:** `POST /api/dev/sims/:id/press` (or `pnpm sim press <node>`, or a `press` step in a scenario) presses it: the node wakes at once and publishes `button_press` with the press time (read from the app's clock, so the development clock moves it too) before its readings, so the pot logs what the node's button action says.
- **A wake** publishes any press and readings kept from earlier wakes (under the time they were taken), then fresh readings, reads its config, then waits up to 2 s for the server's `set_attention` answer (stored in its state, answered with `cmd_result`) before it says it sleeps. With no answer it sleeps after 2 s.
- **Offline** (`offline` fault): a wake that can't reach the server keeps its readings (at most 200, the oldest go first) and any press, and sends them at the next wake that does.

## What changes while it is attached to a normal system

A simulated node's data counts as **test data** unless the node is attached to a normal system now (an open binding to the system or its reservoir). Then its data is **real data on that system**, like a real node's:

| | Simulated node on a test system (or on none) | Simulated node on a normal system |
|---|---|---|
| Its readings and the system's alerts | test system: test alerts | real alerts |
| Its own node alerts (offline, battery, leak, calibration…) | test | real: they notify and reach the digest |
| Export and backup: the node row, its sensors, bindings, calibrations, safety tests, events, readings, Activity about it | left out | in |
| Its simulator state and broker login (`node.sim`) | left out | left out: always written as empty |
| Simulator actions in Activity (`sim.*`) | left out | left out |
| How the app shows it | Simulated badge | Simulated badge, still |

Turn this into real data only on purpose: once exported, backed up or notified, it reads as the grower's own. After a restore the node is back with its history but without its simulator state, so it doesn't run again; it still shows as Simulated. Detaching it (or turning the flag off and re-attaching it to a test system) makes its data test data again for later exports and backups; alerts it already raised keep the kind they were raised with. Turning the flag off doesn't detach a node that is already on a normal system: it stays there, real data, until it is detached.

Without the flag nothing can be on a normal system, so "test data" is exactly "simulated", as before.

## Water safety

[Spec 06](../spec/06-water-safety.md) overrides this flag. It can only make the system more conservative, never less:

- **It decides what data is called, not what any node is sent.** Interlocks, caps and the safety bus live in node firmware and the wired bus (06 §4, WS-STP-02); the server sends no caps or interlock settings at all, and `config/desired` is built from the node itself and its rack, never from which simulated nodes share its system. The flag adds no route, command or config field.
- **A simulated node can't reach real hardware.** Its broker login may write only its own topics (03 §1), and it runs inside the server, so nothing physical moves when it reports a pump or a valve. The simulated trigger (`/api/nodes/:id/sim-trigger`) still refuses real nodes.
- **It can't satisfy a safety gate for real hardware.** The attach-only path still refuses a node with a leak sensor or a water mover, binding one still needs a tested Urgent channel (WS-ALR-05), and a system's commissioning (WS-VER-01) is still the grower's own recorded leak test, never a node's. A test system with a simulated node on it still can't be switched to normal.
- **What it does change is conservative.** A simulated node's leak, overflow or offline alert on a normal system now notifies like a real one: more alarms, never fewer.

`server/test/dev-sim-nodes.test.ts` covers the fence with the flag off and on, the data rules above, and these safety rules.
