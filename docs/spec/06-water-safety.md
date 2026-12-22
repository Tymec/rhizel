# Rhizel — Water Safety Spec

> Status: DRAFT v0.2. **This document overrides all others.** Requirement IDs are `WS-<area>-nn`. No growing system or addon gets built unless it meets every requirement that applies to it.

The system runs inside a home, often a rented one, so the worst outcome is water on the floor, not dead plants. The design is defense in depth. Each layer assumes the one before it has failed:

```
  1. PREVENT    nothing can release more water than the containment holds; no weak points below the waterline
  2. CONTAIN    per-container trays (T1), capacity-rated containment for pumped systems (T2)
  3. DETECT     leak sensors in every tray + on the floor outside the trays; level sensors on every vessel
  4. STOP       local interlocks + wired safety bus stop every water mover within 100 ms of confirmed detection, no network needed
  5. ALERT      buzzer in the room + critical push notification, repeated until acknowledged
  6. VERIFY     commissioning wet tests + guided monthly sensor tests, logged
```

## 1. Prevent

| ID | Requirement |
|---|---|
| WS-PRV-01 | **Never connect to the building's water supply or drain.** Every water source is a finite tank, so a stuck valve can only release one tank's worth. |
| WS-PRV-02 | **Max-release principle.** For every possible single fault (a hose pops off, a pump sticks on, a fitting cracks), the water that can escape must be ≤ the capacity of the containment under that path. This is checked on paper for every new system or addon (template in §8). |
| WS-PRV-03 | **No penetrations below the waterline** unless the system type requires them (RDWC and NFT returns). Level is sensed through the wall (non-contact). Draining is done from the top (pump or siphon), not through a bottom valve. |
| WS-PRV-04 | Any required below-waterline penetration uses a proper bulkhead or uniseal, gets a **48 h dry-paper test** before use, and gets its own leak sensor directly beneath it. |
| WS-PRV-05 | Every hose and tube runs **over containment** along its whole length. A hose that crosses the floor or leaves containment is not allowed. **Exception: supervised manual work** (e.g. siphoning a reservoir into a canister on the floor, grow/03) is allowed while the owner stays next to it the whole time and the receiving canister holds ≥ the full reservoir volume. Nothing unattended and nothing automatic gets this exception. |
| WS-PRV-06 | Hoses are secured at both ends (barbs + clamps or push-fit with locking clips). Hoses on the pump side are short, and no hose is under tension. |
| WS-PRV-07 | Air lines have a check valve, and the air pump sits **above every water line**. This prevents back-siphoning, which is otherwise a slow flood. |
| WS-PRV-08 | Vessels carry a max-fill mark ≥ 3 cm below the rim. Anything that fills automatically must have a `level_high` sensor below that mark (WS-STP-03). |
| WS-PRV-09 | **Light fixtures** hang from their own freestanding frame (01 §3.1). Each one hangs by **two independent means** (ratchet hanger + a safety cord or chain), so a falling panel can't hit or tip a container. The frame's rated load is ≥ 2× what hangs on it. Wheels are locked, and the frame can't tip toward the containers. LED drivers are mounted on the frame upright or on the rack's top shelf, **never directly above open water**. "Open water" means an unlidded vessel. A driver built into a panel that hangs over lidded containers is allowed. Servicing under it with the lid off is fine, because the driver is on the panel above and doesn't hang into the vessel. All cables have drip loops. |
| WS-PRV-10 | **Doser chemistry separation:** every doser channel has its **own outlet line and its own drop point** in the reservoir. There is never a shared manifold or mixing point for concentrates. **Part A ↔ Part B** must never meet concentrated (calcium precipitates). **pH-down (acid) ↔ HOCl** must never meet concentrated (acid + hypochlorite → chlorine gas). Enforced in hardware (separate lines, drop points ≥ 10 cm apart) and in scheduling (07 §3.1). |

## 2. Contain

Containment is **tiered by risk**. What a system needs depends on what can actually go wrong with it. The server computes a **water-risk level** per system:

| Level | When | Requires |
|---|---|---|
| `none` | No free water, or ≤ 3 L of free water, and no water movers, below-waterline penetrations or automatic filling | Care tasks only |
| `static` (= T1) | > 3 L of free water, none of the above | T1 tray, WS-VER-01 wet test before `active`, leak probe once a node exists (WS-DET-09 until then) |
| `active` (= T2) | Any water mover, below-waterline penetration or automatic filling | T2 containment (WS-CON-03) + §8 worksheet before `active`: both the `leak_test` and the `t2_worksheet` commissioning item (WS-VER-01) |

- The level is **computed** from the system type, the container's `volume_l` and the bound water-moving addons. It can be **raised by hand, never lowered below the computed level**. Clearing a hand override (back to the computed level) is allowed and logged. Adopting a pump or auto-fill addon for a system raises it to `active` automatically. **Any rise of the effective level to `active`** (from `none` or `static`, by override or by adopting such an addon) **puts a system in status `active` back to `commissioning`** until its T2 items are done (WS-VER-01).
- **The threshold is on free-water volume.** For water-holding types, `container.volume_l` is the water volume (the UI label is "Water volume (L)"). `soil_pot` always computes `none` whatever `container.volume_l` says (the UI label is "Pot size (L)" and the level ignores it). Only a hand override raises a soil pot.
- If `volume_l` is unknown, the type default applies: `dwc` and `kratky` → `static`; `soil_pot`, `water_culture` and `hydroculture` → `none`; `rdwc`, `nft` and `tower` → `active`.
- The 3 L threshold is a named constant (`STATIC_WATER_THRESHOLD_L = 3`).

| Tier | Applies to | Realistic failures | Containment |
|---|---|---|---|
| **T1 — static** | Containers with **no water movers, no below-waterline penetrations and no automatic filling**: phase-1 DWC buckets and boxes | Drips, condensation, spills while servicing, slow siphon/wicking, overfill by hand | Per-container **shallow tray** + leak probe (WS-DET-09 until the rack node exists) |
| **T2 — active** | Anything with a pump, a below-waterline penetration or automatic filling: tower, NFT, RDWC, doser, exchanger | A hose pops off, a pump sticks on, a fitting cracks. These are fast, large releases. | Capacity-rated containment (WS-CON-03) |

| ID | Requirement |
|---|---|
| WS-CON-01 | **T1 tray:** flat tray under each container, extending ≥ 5 cm past the container footprint on every side, with a rim ≥ 2 cm. Leak probe at the lowest point. **Trips on the first ~1–2 mm of water**, not "when water builds up", so the alarm comes from the first drip. Level the rack so the tray's low point is predictable. |
| WS-CON-02 | **T1 accepted risk:** a T1 tray does *not* hold a fully ruptured 20 L container. This is accepted only because an undrilled HDPE bucket or PP box failing all at once is very unlikely (D13 keeps them undrilled). It's covered by the floor sentinel (WS-DET-02) and the critical alarm. If a T1 container ever gets a below-waterline hole, it becomes T2. |
| WS-CON-03 | **T2 capacity rule — sized by *gravity-releasable* volume.** Leak detection + interlocks (§4) stop pumps in < 100 ms, so pumped water is bounded by detection time. **Gravity doesn't stop when pumps stop.** Containment must therefore hold: **(a)** every litre that can drain by gravity through the worst single failure, with every pump off, **plus (b)** the water in transit (risers, channels, hoses) that falls back when a pump stops, **plus a 50% margin**. Every T2 system documents this in its §8 worksheet. **No T2 system or addon gets commissioned until its containment exists.** |
| WS-CON-03a | **Spray rule:** a pumped line that pops off must not spray *outside* the containment, because then the leak probe never sees it. Secure lines (WS-PRV-06), keep pumped lines inside the tray footprint and below the tray rim where possible, and back this up with WS-DET-07. |
| WS-CON-03b | **Gravity-releasable volume is a design choice.** A sump with no below-waterline penetrations (submersible pump, every line entering over the rim) has a gravity-releasable volume of ≈ 0, so only the in-transit water counts. Prefer designs like this. They turn a "40 L tray" problem into a "3 L tray" problem. |
| WS-CON-04 | Containment never drains to the floor. No overflow lips, no gaps at the corners. |
| WS-CON-05 | Trays are opaque or covered, and wiped dry after servicing. Standing water in a tray = permanent alarm + algae. |

### 2.1 Containment per system type

| System | Tier | Gravity-releasable volume | Containment |
|---|---|---|---|
| DWC bucket, rect DWC box | T1 | — (no penetrations) | Own shallow tray per container (WS-CON-01) |
| Grow tower | T2 | ≈ 0 if the sump is a lidded tub with a submersible pump and every line goes over the rim | **One tray under tower + sump**, covering the drip zone, sized for the riser + tower column falling back (typically 2–5 L) + 50% |
| NFT | T2 | ≈ 0 with the same sump design. Channels slope back into the sump. | **One long shallow tray under the whole footprint** (channels + sump). Channel end caps and joints drip over the tray. Size for the water in the channels + supply line + 50%. |
| RDWC | T2 | **≈ the whole connected volume.** Buckets are linked through below-waterline pipes, so a failed fitting drains *every* bucket down to its own height, with or without pumps. | See §2.2. **Detection-only (no tray) is not allowed.** By the time you read the notification, the water is already on the floor. |
| Doser | T2 | Bottle volumes (small) | Bottles stand in one tray. Lines run over the reservoir trays. |
| Exchanger | T2 | Clean tank (if it has a bottom outlet) / Dirty tank | Tanks stand in a tray sized for the largest tank, or use tanks with top-only connections (then ≈ in-transit only) |

### 2.2 RDWC containment options (decide when RDWC is designed)

| Option | How | Trade-off |
|---|---|---|
| **A — one big tray (recommended)** | One rigid tray or lined frame under all buckets + the control bucket, holding the full connected volume + 50% | Simple and passive. Volume is the catch: 4 × 20 L + 30 L ≈ 110 L → +50% ≈ 165 L, which is ~33 cm deep over 100 × 50 cm. Practical answer: **keep the RDWC small** (e.g. 3 × 13 L + a 15 L control bucket ≈ 55 L → ~16 cm deep lined frame). |
| **B — compartmentalize** | A **fail-closed motorized ball valve** (12 V, closes on power loss / bus trip) on each interconnect. A leak isolates every bucket, so each bucket only needs its own tray sized for **one** bucket + 50%. | Smaller trays, but more parts. The valves are new leak points (each needs WS-PRV-04), and a stuck-open valve defeats the design, so valve position feedback is mandatory. |
| ~~C — sensors only~~ | ~~No tray, leak sensors on the floor~~ | **Rejected:** it detects a flood but does nothing to stop or hold it. |

## 3. Detect

| ID | Requirement |
|---|---|
| WS-DET-01 | One leak probe at the **lowest point of every tray** and every T2 containment. |
| WS-DET-02 | One **floor sentinel** probe on the floor just *outside* the trays, at the side nearest furniture or the downhill side. If it is wet, containment has failed. It is always critical. |
| WS-DET-03 | Leak probes report a fault when disconnected (a third "sense" wire or resistor-coded probe, so open-circuit ≠ dry). A probe nobody can see is a probe that isn't working. |
| WS-DET-04 | Every vessel **served by a node** (except a pot node, below) has at least `level_low` and `level_critical`, and both raise a critical alert: `level_low` after 10 min, `level_critical` at once (systems without a node, such as Kratky, hydroculture, soil pots, water culture and propagation vessels, are covered by care tasks instead). If either sensor reports a fault for 5 min (a battery node: one report more) while its node is up, a `warning` says low water can be missed, the same class as that node going offline (WS-ALR-03); a fault never closes a low-water alert, and its value is never read as a level. A sensor that only goes silent isn't detected by the server yet: that depends on the firmware repeating its value. **Passive vessels served only by a pot node** (01 §2a: Kratky, hydroculture, water culture) are exempt: their level falls on purpose, so their single float (`level_pot` on every pot type) is care information that makes a refill or top-up task due, not a safety sensor (the server refuses the `level_low` and `level_critical` roles for `level_pot`), and their water-risk level stays as the type sets it (§2). Every automatically filled vessel also has `level_high`. Every addon tank has the sensor that matters for it: Clean `empty`, Dirty `full`, doser bottle `low`. |
| WS-DET-05 | Unexpected level change: a reservoir level dropping faster than evaporation and uptake can explain, while no drain job runs, raises a `suspected_leak` warning (server-side, once continuous level exists). |
| WS-DET-06 | Every water mover has a **run verification**: a flow sensor (litre-scale) or a stall/current check, so "pump on but no flow" and "flow while it should be off" both raise faults. |
| WS-DET-07 | **Sump draw-down check (local, on the circulator node):** after a pump starts, the sump level may drop only by the known in-transit volume (± margin) within the fill time. Dropping further while the pump runs = water is going somewhere it shouldn't (a sprayed hose, a blocked return overflowing) → pump stops and the bus trips. With level switches only, `level_low` reached while pumping with a full sump at start = trip. Continuous level (M8) makes this precise. |
| WS-DET-08 | An **independent battery water alarm** on the floor next to the rack, with no connection to any Rhizel electronics. It is the last line of defence while the server, the rack node or the power is down. **Required from phase 1.** |
| WS-DET-09 | **Interim detection, until the rack node with the tray leak probes is commissioned (M3):** systems at water-risk level `static` may run with their T1 trays (WS-CON-01), the WS-VER-01 wet test passed, the WS-DET-08 battery floor alarm, and a care task "check that every tray is dry" every 2 days. During this period there are no water movers, no automatic filling and no `active`-level systems. WS-DET-01, WS-DET-02 and WS-ALR-01 apply from M3 on. **A `static` system that no rack node covers** (e.g. one off the rack) **stays under these terms permanently**: a tray, the wet test, its own battery water alarm in or next to its tray, and the tray-dry care task, until a node with a leak probe covers it. |
| WS-DET-10 | **Readings from external devices are never a safety input** (MQ, 03 §6): a sensor or plug mapped over MQTT from another maker (Zigbee, Tasmota, Shelly, Home Assistant) never counts as a leak or level probe, never gives a WS-DET-06 run verification, and never feeds an interlock, cap, binding, the safety bus, a safety alert, maintenance mode or any WS-VER check. Its values are records and normal warnings only, stored apart from node values; the app refuses to map them to a node, reservoir or rack. A soil pot's device soil moisture may make the pot's Water care task due (a reminder to the grower, like the interval), and nothing more. |

## 4. Stop — local interlocks and the safety bus

### 4.1 Node-local interlocks (each water-moving actuator)
| ID | Requirement |
|---|---|
| WS-STP-01 | A leak on any sensor wired to the node → every water mover on that node **off in ≤ 100 ms from confirmed detection**. Detection itself takes the debounce on top (2 consecutive wet reads at a 50 ms poll, ≤ 100 ms, 02 §3). Latched. |
| WS-STP-02 | **Hard caps live in firmware**, in NVS: max run time per activation, max volume per activation and per 24 h, and min interval. When a cap is hit the actuator is disabled until a human acks it with `safety_ack` and `{ "scope": "cap", "entity": … }` (03 §3), at the node's button or remotely. **Lowering** a cap is accepted over MQTT. **Raising** one needs a physical confirmation on the node: the node holds the new value as *pending* and applies it only if its button is pressed within 60 s; otherwise it emits `config_rejected: caps_not_confirmed`. A leaked broker password or a server bug can therefore make a pump *more* limited, never less (R1). |
| WS-STP-03 | **Fill interlock:** a pump that adds water to a vessel must have that vessel's `level_high` sensor **wired to the same node** (a sensor cable from the vessel to the addon). Losing it, or it faulting, means no filling. |
| WS-STP-04 | **Drain interlock:** a pump that removes water to a tank must have that tank's `full` sensor wired to the same node. |
| WS-STP-05 | **Dry-run interlock:** a pump never runs if its source is at `critical`/`empty`. This protects the pump and avoids the noise. |
| WS-STP-06 | Water movers default to **OFF** on boot, brown-out, reset or watchdog. After a power return they wait until the self-check passes (all safety sensors read and valid, bus healthy) before running scheduled work. |
| WS-STP-07 | MQTT commands **cannot** override an interlock. There is no "force" flag, ever. Clearing a latch needs a physical button press, or a remote ack while every sensor reads OK. |

### 4.2 Wired safety bus (D10)
A daisy-chained 3-wire line (GX12-3) between the nodes on a rack that need it: every node with a water mover or a leak or overflow sensor (01 §1). Nodes without either (phase-1 unit nodes, pot nodes) stay off it.

- **Master** (the rack node) supplies a current-limited "OK" voltage onto the loop.
- **Any node can trip it** by pulling it low (open-drain, through an optocoupler on each node to avoid ground loops through shared water).
- **Every node with a water mover reads it.** Low **or missing** = TRIPPED. A broken cable, unplugged connector or dead master is fail-safe.
- Trip latency target < 100 ms from confirmed detection, independent of Wi-Fi, MQTT and the server.

| ID | Requirement |
|---|---|
| WS-BUS-01 | Any leak, floor sentinel, `level_high` overflow or `full` overflow on any node trips the bus. |
| WS-BUS-02 | Bus TRIPPED → every water mover on the rack stops (aeration is unaffected). **Lights:** only a **floor-sentinel** trip makes the rack node turn off the light plugs (best-effort: water outside containment may reach mains). Tray leaks don't touch the lights (drivers are never above open water, WS-PRV-09, and the RCD covers the rest). After any trip clears, every light group returns to its schedule. |
| WS-BUS-03 | Each node reports bus state in its `safety` payload (03 §3). If the server sees nodes disagreeing about the bus state, that's a fault. |
| WS-BUS-04 | The loop is re-powered only by the master (the rack node). It reads healthy only once the master's latch and every member's source latch are cleared (WS-BUS-07). |
| WS-BUS-05 | **The latch lives at the source and at the master, not on every member.** A member that trips the bus because of its *own* sensor latches that source (and keeps pulling the loop low) until acked. A member that only *sees* the bus go low stops its water movers at once, fails any running job (`failed: bus_lost`, FW-JOB-02), and treats the bus as healthy again once the loop has been back for ≥ 5 s. The master latches every trip it sees while it is supplying the loop, and stores the latch in NVS, so a real trip survives a master reboot: after a reboot the master re-powers the loop only if no latch is stored. **Result:** a rack-node reboot (OTA, watchdog, power blip) stops water movers for a few seconds but doesn't leave every node latched waiting for an ack. A real trip still needs the ack. After the master re-powers the loop following an ack, a loop that a member still holds low shows TRIPPED but does **not** latch the master again. The master latches again only on a new trip after the loop has been healthy. **Exception:** a trip from a tray in maintenance mode is latched by neither the source nor the master (WS-MNT-02). |
| WS-BUS-06 | The rack node refuses OTA and planned reboots while any job is running on its rack (FW-SAFE-10). |
| WS-BUS-07 | **Who clears what.** **(a)** A **source member's** latch (WS-BUS-05) clears only by that node's own button, or by a remote ack while all of that node's own sources read OK. **(b)** The **master's** latch clears by the rack node's button, or by a remote ack while all of the master's own sources read OK. The master then re-powers the loop. If a member still holds its own source latch, that member keeps pulling the loop low, so the master sees it low and shows TRIPPED, and every water mover stays stopped. **(c)** An ack at the master **never** clears a member's source latch. **(d)** With the server down (R1), every latched node needs its own button press, so every node with a safety-bus port has an external button (01 §1). |

⚠ The circuit (master current limit, opto parts, pull-down values, cable length) gets bench-proven at M3 before any water mover exists. **The trip path has to be proven with a worst-case part**, not just the one on the bench: the tripping node must pull the loop below every reader's LED threshold while it sinks the master's full current (pinout §4).

### 4.3 Aeration exception
The air pump is not a water mover. It stays ON during a leak alarm. It is powered by a smart plug with **power-on default = ON** and an **automatic re-enable after 15 min** (Shelly `auto_on`, or a Tasmota rule + timer), so a wrong command or bug can't suffocate roots for long. The rack node watches its wattage (`air_pump_not_running` when power < threshold).

### 4.4 Plants vs. floor
NFT and tower roots dry out within minutes when the pump stops. **The floor still wins.** A leak stops the pump, and the system raises a critical alert saying the plants need attention. A UPS for the pump is a later option. Overriding the leak stop is not.

## 5. Alert

| ID | Requirement |
|---|---|
| WS-ALR-01 | Leak, floor sentinel, bus trip and overflow → **critical**: local buzzer (≥ 85 dB) + push notification, re-sent every 5 min until acknowledged, ignoring quiet hours (M5c; M5a's sensor criticals, low water included, repeat every 30 min). The same 5-minute repeat applies to the other safety alerts, each only while it is critical: the bus nodes disagreeing about the bus, a node holding safe (safe hold), a leak probe fault, a rack node gone silent, and the bus master offline. **Exception:** a bus trip caused by a tray in maintenance mode (WS-MNT-02) is a `warning`. Members only see `BUS_LOST`, so the server attributes the trip to the maintenance tray from the rack node's `safety.maintenance` array (04 `safety-view`). |
| WS-ALR-02 | Buzzer silence lasts 15 min and re-arms while the source is still wet. It is the `safety_silence` command (03 §3) on the rack node (FW-SAFE-01). |
| WS-ALR-03 | Node offline (> 5 min) for any node that owns a water mover or a leak sensor → warning. If the bus master is offline, a critical alert fires. |
| WS-ALR-04 | **Dead-man notification:** the server-side backstop for the same condition as WS-ALR-03's bus-master check, for a node that goes silent without a broker-reported `offline`: if the server hasn't seen the rack node for 10 min, it notifies. The server also calls a **heartbeat** link (healthchecks.io, Uptime Kuma push, …) every few minutes; if the calls stop (server, host, network or power down), the watcher alerts through its own channels. Later the rack node pings its own check too, independent of the server. |
| WS-ALR-05 | **A working push channel is a precondition.** At least one push channel (04 §2 `notify`) must be configured **and successfully test-sent** before any node with a leak sensor or a water mover can be adopted. Only a destination set to receive **Urgent** (or Everything) counts: a web push device or an Apprise service; one that receives only the digest doesn't. While none works, the UI shows a persistent banner. |

**Away mode** (04 §4a) holds back notifications only. It never touches an interlock, a limit or a safety check, and every alert still opens and shows in the app. The tray check (WS-DET-09) is never paused by it or skipped in Catch up, and its reminder goes out as always. Never held: every critical alert, low water, a node, sensor or broker that stopped reporting, a water level sensor in fault, and any leak, bus or safety warning (a probe fault, maintenance about to end). Held until the grower is back: care reminders, pH or EC off target, and the other warnings 04 §4a lists.

### 5.1 Maintenance mode (D17)

Servicing a container (lifting the lid, checking roots, topping up) drips into its tray. Without a maintenance mode, every one of those drips is a critical alarm.

| ID | Requirement |
|---|---|
| WS-MNT-01 | **Scope is one T1 tray, a named group of T1 trays** (`all_t1`), **or one T2 containment on its own** (T2 containments are never part of a group). A group scope is listed per tray in the `safety.maintenance` array (03 §3). The **floor sentinel is never in scope** and is never muted. **Every tray and T2-containment leak probe is wired to the rack node** (`leak_tray_*`, `leak_t2_*`, 01 §3), which owns maintenance mode, the buzzer and the `safety.maintenance` array. **Addon-internal leak sensors** (e.g. an exchanger's `leak_base`) are never in a maintenance scope: they always trip normally. |
| WS-MNT-02 | In maintenance mode, a wet probe in that tray **doesn't sound the buzzer** and is pushed as a `warning`, not a `critical`. **The bus still trips** and every water mover serving that container stops. You don't want a pump running while you work on it anyway. The trip is **non-latching**: it clears by itself once the probe has read dry for ≥ 10 s, with no ack, and it never turns off the lights (WS-BUS-02). |
| WS-MNT-03 | **It always expires.** Default 30 min, extendable up to 4 h. A push 5 min before expiry offers "Extend 30 min". There is no "until turned off" setting. |
| WS-MNT-04 | **On exit, the tray must be dry.** If its probe is still wet when maintenance ends (by timer or by hand), it raises the normal critical alarm. The fix is to wipe the tray (WS-CON-05). |
| WS-MNT-05 | **Entering it:** from the web UI (per container), or **locally on the rack node** (button: double-press = maintenance for all T1 trays for 30 min) so it works with the server down. The rack node owns the tray probes and the buzzer, so the mode is enforced there. |
| WS-MNT-06 | *(later, optional)* A **lid sensor** (a reed switch + magnet on the lid) enters maintenance automatically when the lid is lifted. Putting the lid back starts a 10 min grace period to wipe up, then the mode exits (WS-MNT-04 still applies). |
| WS-MNT-07 | Every entry and exit is logged as an event (`maintenance_on` / `maintenance_off`, with the scope and who started it) and creates a `maintenance` log entry. |

## 6. Verify

| ID | Requirement |
|---|---|
| WS-VER-01 | **Commissioning wet test** for every new system or addon at water-risk level `static` or `active` (§2): fill it, leave it 48 h over dry paper towels, and tick it off in a UI checklist that is logged (`commissioning` kind `leak_test`). Required before the system goes `active`. Systems at level `none` and propagation vessels are exempt. **A system at effective level `active` reaches status `active` only with both a `leak_test` and a `t2_worksheet` item** (T2 containment exists and the §8 max-release worksheet is done, WS-CON-03). Any rise of the effective level to `active` puts an `active` system back to `commissioning` (§2). **Stale tests:** a leak test recorded before the latest container change, or before the latest return to `commissioning`, is stale. A system re-entering `static` from `none` needs a new test. A container change on an `active` `static` system keeps it `active`, with a "re-test recommended" warning. For a `static` system without a `rack_id`, the test also records that its own battery water alarm is in place (WS-DET-09). |
| WS-VER-01b | **Sensor-trigger checklist, per node or binding:** trigger every leak and level sensor by hand. It is required before that binding counts for interlocks or any safety claim (M5c; M5a's level alerts and tasks are notifications only and don't wait for it), whether the node was there from the start or attached to an already `active` system later. Ticked off in a UI checklist and logged (`commissioning` with `node_id`, text, and kind `sensor_checklist`, 04 §3; built in M5b). |
| WS-VER-02 | **Monthly guided sensor test** (this is separate from maintenance mode, §5.1)**:** the UI puts nodes in `test` mode (no buzzer storm, no actuator latch for the tested sensor). You dip each leak probe and the UI confirms it was seen. A probe untested for > 35 days → warning. |
| WS-VER-03 | **Addon dry runs:** a doser or exchanger runs its first 10 jobs in `simulate` mode (computes and logs, doesn't pump), then in `confirm` mode (asks on the phone before each job), and only then `auto`. |

## 7. Quiet (noise budget)

| ID | Requirement |
|---|---|
| WS-NOI-01 | Continuous noise ≤ 35 dB(A) at 1 m during quiet hours (default 22:00–07:00) is the **target**. **Accepted exception:** common diaphragm air pumps (often rated < 45 dB) exceed it. A build may accept this and judge it in use. If it bothers, the fallback is a ventilated, foam-lined box. |
| WS-NOI-02 | Air pump on a foam pad, hanging free of the rack (no resonance). Air flow balanced with needle valves rather than bleeding to open air. |
| WS-NOI-03 | Circulating pumps are brushless DC, decoupled with rubber mounts. Return lines end **below** the water surface (no splashing or trickling). |
| WS-NOI-04 | Dosing, draining and refilling are **not scheduled during quiet hours** unless needed for safety. |
| WS-NOI-05 | No buzzer or alarm sound except for critical alerts. Warnings are push + LED only. |

## 8. Max-release worksheet (template, one per system or addon)

| Fault | Water source | Max release (L) | Containment under the path (L) | OK? |
|---|---|---|---|---|
| Hose off at pump outlet | Clean tank | 20 | T2 containment 30 | ✔ |
| Bucket drips / overfilled | Bucket #1 (T1) | < 2 | T1 tray ~3 | ✔ (full rupture = accepted T1 risk, WS-CON-02) |
| … | | | | |
