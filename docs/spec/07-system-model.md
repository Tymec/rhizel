# Rhizel — System Model & Addons

> Status: v0.4 (2026-11-28; built in the app: the types `dwc`, `kratky`, `hydroculture`, `soil_pot`, `water_culture`, the `round`, `round_tapered` and `rect` containers and the `single` and `grid` layouts; the rest is planned). Defines how DWC, RDWC, NFT, towers, addons, soil and water plants and propagation fit one model, so the future ones don't need a redesign.

## 0. Words

One word per thing, used the same way in every doc, the app and the code.

| Word | Means | Examples | Not |
|---|---|---|---|
| **System** | A grow setup: a container (or several) with its spots. Plants live in its sites. Works with no electronics at all. | DWC bucket, Eurobox DWC, Kratky jar, soil pot, tower, NFT, RDWC | not the ESP32 on it |
| **Area** | An optional named spot in one room where systems and propagation vessels stand. A plant is in the area of its system or vessel. Not nested. | windowsill, top shelf, table, floor | not a navigation level, not a rack (a rack's tiers can each be an area); called a zone in early notes |
| **Node** | A Rhizel ESP32 board that describes itself over MQTT and is adopted in the app. Has a **role**. | unit node (pH/EC/temp on a system), pot node (battery, on a passive pot), rack node (safety bus, plugs, lights), circulator | not a phone, not a lamp |
| **Addon** | A node that adds automation to systems, with its tanks and pumps. A kind of node. | doser, exchanger, auto top-off | not a software plugin |
| **Entity** | One sensor or actuator a node exposes. Bound to a reservoir, system, rack or tank. | `ph`, `leak_base`, `fill_pump` | |
| **Equipment** | Anything that does a job but isn't a node. Optionally on a smart plug (metered or not), which is how its energy is counted (MF). | grow lamp, pump, fan, air pump, heater, camera, battery floor alarm | |
| **Fixture** | Equipment that gives light. | LED panel, vertical bar | |
| **Light group** | Fixtures switched by one plug, dimmed by at most one channel, with one schedule. | `lg_main`, `lg_short` | |
| **Plugin** | A separate software service that registers with the app and opens from its Plugins section (05 MD). | the 3D view (M6) | not an addon |
| **Push device** | A phone or browser subscribed to web push. | | not a node |

## 1. Two layers: physical model vs. nodes

Nodes are *electronics*. The physical model is *water and plants*. They are kept separate and joined by **bindings**.

```
Location (room) ──► Rack ──► System ──► Reservoir   (water-holding types only: a connected
      │                         │                      body of water, volume, targets)
      │                         └──► Site            (a net pot / a pot position; the reservoir
      │                                                 is optional, none for soil_pot)
      ├──► free-standing System (soil pot, hydroculture pot) ──► Site
      └──► Propagation vessel ──► Seed batch ── graduates into ──► Plant

Plant (species, origin, stages, photos, health, harvests)
      └── placed in (over time) ──► Site | Propagation vessel

Nodes ── expose ──► Entities ── bound to ──► Reservoir / System / Rack / Tank
                                (role in binding: "ph", "level_high", "fill_pump", ...)
```

- **Reservoir** = one connected body of water. pH, EC and temperature belong here, not to a node. Their targets are set on the reservoir's own system (a row per system in `target`), so water metrics are checked once per reservoir. An RDWC is one reservoir that spans N buckets.
- **Location** = a room. Racks, free-standing systems (a soil pot on a windowsill) and propagation vessels belong to one.
- **Area** = an optional spot in a room (`shelf`, `table`, `windowsill`, `floor`, `other`, with a free name). Systems and vessels may stand in one area of their own room; things with no area sit in the room. Areas and racks are independent: a system can have a rack, an area, both or neither (design `2026-12-10-areas-design.md`). An area isn't moved between rooms; moving a system or vessel to another room clears its area unless one in the new room is given.
- **A plant added the short way** (Add plant, or `new_home` on the API) gets its own `soil_pot` or `water_culture` system named after it ("Basil pot", "Basil jar"), with one site, in a room the grower named or picked; the system is `active` at once (water-risk level `none`).
- **Site** = one plant position (a net pot, a pot). Sites are generated from the container's **site layout** (§1a). A site can hold **several plants** (two cuttings in one vase). `site.reservoir_id` is null for types without a reservoir (`soil_pot`).
- **Plant** = a first-class record: species, cultivar, origin, stage history, photos, journal, health and harvests (§1b). It is **placed in** a site or a propagation vessel, and its placement history is kept.
- **Tank** = a non-growing vessel (doser bottle, Clean tank, Dirty tank).
- **Equipment** = anything that does a job but isn't a node (§0): lamps, pumps, fans, the air pump, heaters, cameras, a battery floor alarm. In the app (gear) its kinds are `light`, `pump`, `air_pump`, `fan`, `heater`, `camera`, `tool` (a hand tool such as a pH pen) and `other`, and its scope is its whole room, or any mix of areas and picked systems, vessels and plants in its room (an area pick follows what moves in and out; deleting the area turns the pick into what it held). A light also marks which of the things it reaches sit beside it rather than under it. A tool draws no power and has no state, only upkeep (reminders and a log) and photos. For the other kinds, state (a light's level and on/off times, a fan's speed, a heater's set point and probe temperature, measured watts, and lux readings) is a record that feeds energy costs and the plant's light line, never a safety input: no interlock, cap or alert reads it. **A camera is never a safety input:** it is any make's network camera, reached at one still-picture address and, if it has one, a live video address, its scope is what it looks at, and its pictures are for looking and keeping only; no interlock, cap, alert, rule or notification reads one. It may sit on a smart plug; `power` says how its energy is counted for costs (05 MF): `metered` (the plug measures it; M3, stored but not counted until then), `fixed` (watts × `hours_per_day`; from a light group's schedule at M3) or `none`.
- **Fixture** = equipment that gives light. It serves one or more systems but isn't part of their water. A fixture has a **mount** (`overhead` on a frame, `vertical` bars around a tower, `side`) and a position. Several fixtures can serve one system (a tower lit by 4 vertical bars), and one fixture can serve several systems (one panel over two buckets).
- **Light group** = the unit of control. It's a set of fixtures switched by one plug and dimmed by at most one dimming channel, with **one schedule**. Photoperiod is set per light group, so plants with different needs can sit under different groups (Q5).
- **Binding** = "entity `rz-unit-a1b2c3/ph` measures reservoir `R-1`", or "entity `rz-exch-…/fill_pump` fills reservoir `R-1`". Bindings are made in the UI (adoption wizard). Sensible defaults come from the node's preset.
- When a node is swapped, its bindings move to the new one and the reservoir's history continues.
- **A system needs no node.** Attaching a node later only adds bindings; adopting a water-moving addon is the one case that changes the status (§2).

## 1a. Containers & site layouts

A Eurobox is **not a different system** from a bucket. Both are `dwc`: one reservoir, no pumps, the same node and the same safety tier. What differs is the **container** (shape and size) and the **site layout** (how many plants sit where). Both are server-side data, not node properties.

### Container
```jsonc
{ "shape": "round_tapered",            // round | round_tapered | rect; tube (tower) and channel (NFT) come with M7
  "dims_mm": { "top_d": 300, "bottom_d": 260, "h": 360 },   // or { "l": 400, "w": 300, "h": 220 } for rect
  "volume_l": 20,                     // free-water volume for water-holding types (pot size for soil_pot, which never counts)
  "fill_mark_mm": 280,                 // max-fill line (WS-PRV-08)
  "level_marks_mm": { "low": 180, "critical": 120 } }
```
`volume_l` is the **free-water volume** (UI label "Water volume (L)"). The 3 L water-risk threshold (06 §2) uses it. For a `soil_pot` it is the pot size (UI label "Pot size (L)"): the water-risk level ignores it and is always `none` unless raised by hand. The reservoir's `volume_l` follows it.

Why shape matters beyond the 3D model:
- **Litres per cm of height.** A tapered bucket loses fewer litres per cm near the bottom; a rectangular box is linear. This feeds level → volume (M8), and volume feeds dosing math and the HOCl dose.
- **Buffer.** A shallow box holds less water per plant, so EC, pH and temperature move faster and the level drops faster. Top-up reminders scale with **litres per plant** (see the guideline below); alert durations scaling with it too is planned (M5b or later; M5a uses fixed out-for times).

### Site layout (templates)
| Layout | Used by | Parameters | Site IDs |
|---|---|---|---|
| `single` | DWC bucket | — | `S1` |
| `grid` | Eurobox, any rect DWC lid, ebb & flow | `rows`, `cols`, `pitch_mm`, `pot_mm`, `margin_mm` | `R1C1` … `R{r}C{c}` |
| `channels` (M7) | NFT | `channels`, `sites_per_channel`, `pitch_mm` | `CH1-03` |
| `tower` (M7) | Grow tower | `faces` (or columns), `levels`, `pot_mm`, `stagger` | `A1` … (face letter + level from the bottom) |
| `custom` (later) | Anything odd | explicit list of `{id, x, y, z}` | free |

- Choosing a layout generates the sites, positions them on the 3D model, and validates the geometry. Pots must fit the lid with `margin_mm` to the wall, and the UI warns when spacing is below the crop's minimum.
- A site can be **empty** (hole plugged, or no plant placed yet), so a 2×3 lid with 5 plants is fine. "Empty" means the site has no open placement. It is derived from placements, not a status. (`site.status` is only `active | removed`.)
- **Changing the layout later** (re-drilled lid) keeps the old sites' history; they're marked `removed`.

### Mixed plants in one reservoir
All sites in a reservoir share **one water**, so they share **one set of targets**.
- Each plant has its own species + cultivar + stage (two strawberry cultivars side by side are fine, and so is a tower with lettuce next to basil).
- **The reservoir's targets default to the intersection of its plants' care-profile ranges.** Planned (M5b or later): if the intersection is empty or narrower than a set minimum (e.g. pH band < 0.3), the UI warns "these plants don't belong in the same water"; today an empty overlap simply has no target.
- Stage is per plant, but the nutrient strength is per reservoir. When stages differ, the UI will use the **majority stage** and show which plants are off-profile (planned; M5a uses the overlap of every living plant's profile).
- Disease is shared too. Root rot affects every site in the reservoir, so plant-level health notes link back to the reservoir timeline.

### Hand tools are not safety calibration
A hand tool (a pH pen, a meter) is equipment of kind `tool`. Calibrating or cleaning it is a care log on the equipment and a note on how it went; it is advice and history only. It never changes a node's calibration, `calibration_due`, a dosing lockout or any other interlock (06); the node's own calibration stays on the node.

### What the node reports vs. what the server owns
The node is electronics, and it can be moved to another box tomorrow. So:
- A node *may* carry a **suggestion** in `meta.hint.container` / `meta.hint.layout` (set in its build profile or captive-portal setup, e.g. `{ "layout": { "type": "grid", "rows": 2, "cols": 3 } }`).
- The server uses it **only as the default in the adoption wizard**. After adoption, container and layout live on the server's **`system`** record (sites hang off the system) and are edited in the UI. For a single-container system, the reservoir's `volume_l` follows `container.volume_l` on every container change, and a container change is re-checked against the layout. Multi-container systems (RDWC) are revisited at M7. A different hint from the node later is shown as "node suggests a different layout", never applied silently.

### Sizing guideline (shown in the UI when choosing a layout)
| Crop | Min pitch | Min water per plant |
|---|---|---|
| Alpine / wild strawberry | 12–15 cm | ~1.5–2 L |
| Lettuce / herbs | 15–20 cm | ~1–2 L |
| Pepper / tomato | 1 per container | ≥ 15–20 L |

## 1b. Plants & propagation

- **Origin:** `seed` (graduated from a seed batch), `cutting` or `division` (optionally linked to its **mother plant**), or `bought`. The starting stage defaults from it (seed → `germinating`, cutting → `rooting`, bought → chosen in the form). If the species doesn't have that stage, the species' first stage is used.
- **Placement** is a history. Normally a plant moves once, from a propagation vessel into a system, and stays. Moving between systems is possible but rare; a new crop normally gets a new container.
- **End of life** (`dead`, `given_away`, `composted`, `lost`, `divided` into new plants) keeps all history. Its open health issues are resolved at the end (never before they started), noted "plant ended"; so is one added afterwards.
- **Bring back:** ending can be taken back, for any end reason and with no time limit. **Undo** (on the toast after ending) restores exactly what ending changed: the same place, and the issues it resolved are open again. **Bring back** later (on the ended plant's page) asks where it goes: not placed (the default), its old place, or somewhere else. Resolved issues stay resolved, care reminders count from today and late one-off tasks of the plant are skipped. It never moves another plant: a spot or pot taken meanwhile can't be chosen. A vessel or single-spot system archived or retired after emptying with this plant comes back with it (a system that can hold water starts in commissioning again), unless it was used since. The stretch it was ended stays in its history and doesn't count in costs.
- **Undo a change:** adding plants, a move, a stage, an ending, a seed batch's count and a graduation can be undone from their Activity entry for 7 days, whoever made them ([04 §4b](04-server.md)). It puts back what that change did and never touches what came after it: a plant that has gained history since (care, photos, notes, another move) stays, and undo says why. After 7 days the ordinary ways remain: move it, set the stage, record a new count, Bring back.
- **Tracking:** a plant is `full` (care tasks, profile) or `display` (kept on the list, no care reminders). Settling in after a move and resting change its care for a while ([care modifiers](../design/2026-11-24-care-modifiers-design.md)).
- **Seed packets** hold the seeds a batch is sown from (count left, germination rate; [seed stash](../design/2026-11-25-seed-stash-design.md)); the **wishlist** holds plants and seeds still to get ([wishlist](../design/2026-11-26-wishlist-design.md)). **Care guides** are written advice about one thing (a plant, a kind, a place or a device); the server never acts on them.
- **Propagation vessels** are temporary (a rockwool tray, a LECA jar, a glass of water). When the last plant leaves, the UI offers to archive the vessel.
- **Seed batches** record the sown count, pretreatment (stratification, soaking) and a time series of sprouted/alive counts. **Graduating** turns chosen seedlings into plants and records the rest as given away or composted, so germination and survival rates stay. A sprout stays part of its batch (its counts) until it moves to its own pot or system: graduating refuses a seedling whose target is the batch's own vessel. A batch has its own dated **notes**, written, edited and deleted like a plant's and allowed on a done batch too. Graduating leaves them on the batch, never copied: each plant from it links there, and its History counts them ("3 notes on the batch"). A plant graduated too early can be **put back**: it returns to the batch as a seedling (one fewer graduated), its photos and its notes' photos move to the batch (keeping the plant's name, shown as "From …"), its notes move to the batch too, its own care rules and its finished tasks are kept in the activity entry, and the plant record is removed (not ended). Old activity about it opens the batch. Rows that point at a plant by type and id (photos, care, readings, uses, costs) are guarded in the database like a foreign key, so a write racing the removal fails cleanly instead of pointing at nothing. Only a living plant with nothing but photos and notes can go back; a done batch opens again.
- **Species** come from built-in files in the repo plus user-made species and edits (D20). A plant's effective care profile = its species' stage profile + its own overrides. A species may carry `harvest: false` (absent means grown for food): its plants don't offer the Harvest button on the plant page (a ficus, a monstera). Harvests already logged still show.
- **Stages** use one shared vocabulary: `germinating, rooting, seedling, vegetative, flowering, fruiting, growing, dormant`. Each species declares an ordered subset of it, and care templates match stages by these names (04 §4a).

Full detail: [app v1 design §5](../design/2026-11-20-plant-app-v1-design.md).

## 2. System types

| Type | Reservoirs | Typical nodes | Water movers | Specific safety |
|---|---|---|---|---|
| `dwc` | 1 per container | 1 `unit` | none | Simplest. No penetrations at all (WS-PRV-03). Covers buckets (`single` layout) and Euroboxes or other rect boxes (`grid` layout). |
| `rdwc` | 1 (spans control bucket + N buckets) | `unit` on the control bucket + `circulator` + optional `satellite` per bucket | return pump | Penetrations unavoidable: WS-PRV-04 for each one. The whole connected volume is gravity-releasable, so containment option A or B (06 §2.2) is decided **before** building. Option B adds fail-closed valves with position feedback. A level differential between buckets = blocked line. |
| `nft` | 1 sump | `unit` + `circulator` | supply pump | Flow verification is mandatory: a stopped pump dries roots in minutes (warning → critical). Channel overflow sensor at the outlet end. Sump draw-down check (WS-DET-07). One shallow tray under the full footprint (06 §2.1). |
| `tower` | 1 sump | `unit` + `circulator` (+ `satellite` at the top) | lift pump | Sump with no below-waterline penetrations (WS-CON-03b), one tray under tower + sump, sump draw-down check (WS-DET-07). Top overflow sensor. Splash-free return (WS-NOI-03). Pump on/off schedule with night-off option. **Lighting:** vertical LED bars around the tower (its own light group). Overhead panels can't light the sides of a 1–1.5 m column. |
| `kratky` | 1 per container | **none** (passive); optional `pot` (roots-dry float + water temp, 01 §2a), or `unit` if pH/EC are wanted | none | No air, no pump. The water level drops on purpose to form the root air zone. Monitoring is by manual readings and care tasks (04 §4a); a pot node makes the refill task due from its float. |
| `hydroculture` | 1 per pot | **none** (passive); optional `pot` (reads the float indicator at MIN, 01 §2a) | none | A decorative pot with an inner culture pot, clay pebbles and a float indicator (MIN/OPT/MAX). Typically a houseplant. Care tasks (04 §4a); with a pot node the refill is due a set number of days after MIN is reached. |
| `soil_pot` | none (1 pot) | **none**, optional `pot` node (capacitive moisture, light, temp/RH, 01 §2a) | none | Not hydroponics. Care tasks: water, fertilize, repot, pests. **No automatic watering** unless it meets 06 (a watering pump is a water mover). |
| `water_culture` | 1 per vessel | **none**; optional `pot` (top-up float + water temp) | none | A plant living long-term in water (not propagation). Care tasks: change and top up the water. |
| `dutch_bucket`, `ebb_flow`, … | — | — | — | Added later by writing a preset + a 3D model, with no protocol changes |

The server treats system types as **templates**: required bindings (once a node is attached), default targets, default care rules, a 3D model generator, and a list of applicable safety requirements. **No system needs a node to go `active`.** Status follows the **water-risk level** (06 §2), which the server computes from the type, the container volume and the bound addons: level `none` (e.g. `soil_pot`, `hydroculture`, a small `water_culture`) goes `active` as soon as it's created; level `static` (e.g. `dwc`, `kratky`) stays `commissioning` until its WS-VER-01 leak test is done, and level `active` until it has both a `leak_test` and a `t2_worksheet` item. **A node never changes a system's status, except that adopting a water-moving addon raises the level to `active`, which returns the system to `commissioning` until its T2 items are done.** Otherwise attaching a node only adds bindings. Each node or binding needs its own sensor-trigger checklist (WS-VER-01b) before it counts for interlocks or safety claims (M5c; M5a's level alerts are notifications only). The pumped types (`rdwc`, `nft`, `tower`) are **not creatable in app v1**. They are enabled at M7 and are level `active`, so they need the T2 containment + §8 max-release worksheet checklist item before `active` (WS-CON-03). They can't run their pumps until their circulator node is adopted and commissioned. Systems without a node are tracked through manual readings and care tasks.

## 3. Addons

Addons are nodes that **serve** reservoirs. Like a multi-material unit on a 3D printer, they're optional, plug into the existing ecosystem, and the server orchestrates them.

### 3.1 Doser (`role: doser`)
- **Hardware (outline):** peristaltic pumps (12 V DC, MOSFET-switched; stepper-driven later for precision). **The board is built with 6 channel outputs, and 4 are fitted at first** (D14):

  | Ch | Liquid | Why |
  |---|---|---|
  | 1 | `part_a` | Base nutrient, raises EC |
  | 2 | `part_b` | Base nutrient, always paired with A (A → mix → B) |
  | 3 | `ph_down` | **This is the "X".** In DWC with fruiting plants, pH almost always drifts **up**, so pH-down is the corrective you'll actually use. |
  | 4 | `hocl` | Sterilization, dosed on a schedule and by volume |
  | 5 | *spare* → `cal_mag` | Fit it if fruiting crops show calcium problems (blossom end rot) or you use soft or RO water |
  | 6 | *spare* → `ph_up` / 3rd nutrient part | `ph_up` is rarely needed. If you switch to a 3-part line (Grow/Micro/Bloom), this becomes the third part. |

  The liquid on each channel is **config, not code**. Adding a channel means plugging in a pump and naming it in the UI. Each bottle has a `low` level sensor. Every channel has its own outlet line (WS-PRV-10).
- **One doser can serve several reservoirs:** either one line per (channel × reservoir), or a later valve-manifold design. The routing is a binding: `channel part_a → reservoir R-1 via line 1`.
- **Calibration:** ml per second (or per step) per channel, measured in the UI with a measuring cylinder.

**Control split (R2):**
| Server (brain) | Doser firmware (guarded executor) |
|---|---|
| Reads fresh, calibrated pH/EC/volume for the reservoir | Executes `dose {channel, line, ml}` only if every local check passes |
| Computes a **conservative** dose: moves only a fraction of the way to target, using reservoir volume | Per-channel caps: max ml per dose, per reservoir per 24 h, min interval (WS-STP-02) |
| Waits for mixing (e.g. 15 min with aeration on), re-measures, repeats | Refuses while: the bus is TRIPPED, the bottle is `low`, or the target reservoir node is offline (its LWT says `offline`, or any bound state is older than `max_age_s`) or its readings are stale (it subscribes to the bound unit node's state and `status`) |
| Never doses A and B back-to-back (A → mix wait → B). Never doses `ph_down` and `hocl` within the same mixing window. | Logs every dose as an event with the actual ml |
| HOCl: dosed from **schedule + reservoir volume + target ppm**, not from a sensor (optional ORP later). Every dose auto-creates a `sterilize` maintenance entry. | Daily HOCl cap computed from the reservoir volume set in config |
| Locks out dosing if pH calibration is overdue, or the pH probe slope < 85% | — |

Rollout per WS-VER-03: `simulate` → `confirm` → `auto`.

### 3.2 Exchanger (`role: exchanger`) — drain/refill, robot-mop style
- **Hardware (outline):** a Clean tank (finite, filled by hand, WS-PRV-01) and a Dirty tank (emptied by hand). A drain pump (reservoir → Dirty) and a fill pump (Clean → reservoir), both 12 V DC with flow sensors. Sensors: Clean `empty`, Dirty `full`, **and the served reservoir's `level_high` wired to the exchanger** (WS-STP-03).
- **Tank sizing rule:** Dirty capacity ≥ the largest reservoir it serves (a drain must never stop halfway because Dirty is full). Clean capacity ≤ what its T2 containment can absorb (WS-PRV-02).
- **Jobs** (long-running and cancellable, progress reported):
  - `drain {reservoir, to: "critical" | litres}`
  - `fill {reservoir, to: "high" | litres}`
  - `change {reservoir}` = drain → (optional rinse) → fill → hand off to the doser to mix → `reservoir_change` maintenance entry
  - `top_up {reservoir}` = fill with plain water to the normal mark (EC drift correction then comes from the doser)
- **Volume accounting:** the flow meter counts litres in and out. A mismatch with the level-sensor transitions → fault (possible leak, WS-DET-05).
- Drain and fill never run at the same time on the same reservoir. Both stop on bus trip, on `full`/`high`, on a volume cap, or on a time cap.

### 3.3 Generic addon contract
Any future addon (auto top-off from a single tank, chiller, CO₂, …) must meet the list below. A camera isn't an addon: it is equipment (§1), not a node, and has no part in this contract.
1. Be a Rhizel node with its own `meta` (role + entities + capabilities).
2. Declare which **binding roles** it needs (`fills: reservoir`, `doses: reservoir`, `measures: reservoir`, …).
3. Expose long-running operations as **jobs** (03 §3).
4. If it moves water: meet every `WS-STP-*` and `WS-BUS-*` requirement, and ship a §8 max-release worksheet.

## 4. Continuous volume sensing (needed by addons)

Dosing math and exchange accounting need **litres**, not just low/critical switches.

- Candidate A ⚠: a **bubbler** sensor. A thin air line tapped off the existing air pump (needle valve) runs to the bottom of the reservoir, and a differential pressure sensor at the top measures back-pressure ∝ water depth. No electronics in the water, no penetration, and the air purge stops the tube clogging. Depth → litres via a per-container lookup table (tapered buckets).
- Candidate B: a hydrostatic pressure sensor in a still tube (drifts as the trapped air dissolves).
- Candidate C: ToF distance sensor under the lid (condensation risk).

Decision at **M8**, before the doser (M9). Until then, switches + manual volume entry.
