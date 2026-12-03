# Build template

The specs in [`spec/`](spec/) say **what** Rhizel needs. This template is for writing down **your** build of it: your space, containers, plants, lights and parts.

**How to use it:** copy this file into a folder git ignores, e.g. `notes/reference-build.md` (`.gitignore` already leaves `notes/` out; or add your own folder to `.git/info/exclude`), and fill it in. Keep your build docs (this one, shopping lists, plant notes) there. That keeps your crops, shops, prices and location out of the shared repo. Once the app runs, your plants and containers live in the app, and most of this file isn't needed any more.

Delete the hints in *italics* as you fill things in.

---

# My build

> Last updated: *date*. Local only.
>
> Shopping lists: *links to your lists in your notes folder*. Plant inventory: *link to your inventory, or §5 below*.

## 1. Environment

| | My build | Spec consequence |
|---|---|---|
| Space | *Indoors? Rented (no drilling)? Which room?* | Freestanding rack + light frame (00 §2) |
| Tap water | *Hard or soft? Tap-water EC if you know it.* | Nutrient version, Cal-Mag need (grow/03) |
| Mains | *Voltage. A 30 mA RCD is required on the rack feed: is there one in your fuse box (30 mA / ΔI + a T button), or do you need a plug-in adapter? (05 Q8)* | 30 mA RCD on the rack feed (01 §3) |
| Server host | *Any small amd64 or arm64 box that runs Docker* | Resource budget in 04 §1 |
| Network | *LAN only? How do you reach it remotely (VPN)? Reverse proxy + HTTPS?* | 04 §1 (HTTPS, base URL from config) |
| Notifications | *Web push devices; Apprise services (Gotify, Discord, ntfy, …) and what each receives; heartbeat watcher (healthchecks.io, Uptime Kuma, …)* | D7, WS-ALR-05 |
| Timezone | *POSIX TZ string, e.g. `CET-1CEST,M3.5.0,M10.5.0/3`* | FW-TIME-01, quiet hours, digest |
| Rack and trays | *Rack and shelf size; tray size per container (≥ 5 cm bigger on every side, measured at the floor). N trays in a row need Σ(tray widths) of shelf, so check the sum fits.* | WS-CON-01, 05 Q14 |

## 2. Phase 1 systems

One row per container. Water-risk level per 06 §2 (`none` ≤ 3 L free water and nothing moving water; `static` > 3 L; `active` = any pump or auto-fill).

| Container | Type / layout | Volume | Water risk | Plants | Notes |
|---|---|---|---|---|---|
| *e.g. DWC bucket #1* | *`dwc`, `single`* | *litres* | *static* | *e.g. one fruiting plant* | *net pot size, air stones, support* |
| *e.g. rect box (L × W × H cm)* | *`dwc`, `grid` rows×cols* | *usable litres* | *static* | *e.g. one short plant per spot* | *pot size, pitch (07 §1a)* |
| *e.g. hydroculture pot* | *`hydroculture`* | *~2 L* | *none* | *e.g. a houseplant cutting* | |

Until the rack node exists, every `static` container needs a tray, the 48 h leak test, a battery floor alarm and the tray-dry check every 2 days (WS-DET-09).

## 3. Shared equipment

- **Air pump:** *model, number of outlets (one per bucket + one per stone in a box), noise rating (WS-NOI-01)*
- **Nutrients:** *product line (2-part A+B?), Cal-Mag if your water needs it (05 Q12), pH-down, how you'll check pH and EC at first*
- **Smart plugs:** *model; must have a local API, power metering, power-on state and an off-timer (01 §3)*
- **Floor water alarm:** *model (WS-DET-08)*

## 4. Light groups

| Group | Fixture | Serves | Dimming (`none` / `0_10v`) |
|---|---|---|---|
| `lg_main` | *strong light sized for the tall plants' footprint* | *tall plants* | *check the 0–10 V wires at M3* |
| `lg_short` | *small light, ~30–60 W* | *short crops* | |

*Height check: container + plant height + 40–60 cm to the light. If that's more than your frame, plan to top tall plants (grow/04).*

## 5. Plant inventory

Same columns as the app's plant form (the stages come from the shared vocabulary in 07 §1b), so the list can be entered (or bulk-imported) later.

| Name | Species | Cultivar | Origin | Where | Stage | Since | Notes |
|---|---|---|---|---|---|---|---|
| *e.g. Tomato 1* | *Solanum lycopersicum* | *the cultivar* | *seed / cutting / division / bought* | *container or propagation vessel* | *germinating / seedling / …* | *date* | |

**Planned / wishlist:** *plants you want later, and what they need (container, light, season)*

## 6. Notes

*Decisions you made and why, parts that didn't work, things to try next.*
