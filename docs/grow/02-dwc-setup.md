# 02 — DWC Setup (bucket & rectangular box)

Building a container, testing it, and transplanting into it. Electronics are optional at this stage. Everything works by hand first.

## Parts per container
| Item | Bucket | Rectangular box (e.g. Eurobox) | Notes |
|---|---|---|---|
| Container + lid, **opaque** | ~20 L food-grade | e.g. a 40×30×22 cm box, with a stacked shallow box or a flat board as the lid | Light in the water = algae. Wrap or paint it if it's translucent. White outside = cooler water. |
| Net pot(s) | 1 × ~140 mm | A grid of small pots, e.g. 2×3 × 50 mm | See the layout guide in [07 §1a](../spec/07-system-model.md) |
| Clay pebbles, hydroponic grade | ~3 L | ~2 L | Rinse until the water runs clear |
| Air stones | 1 large disc (~125 mm) | 2 smaller stones, spread out | |
| Silicone airline 4/6 mm + **check valve** + flow valve | 1 line | 2 lines (one per air stone) | |
| Rubber bung / grommet for the **service port** | 1 | 1 | ~25 mm |
| Shallow tray | 1 | 1 | ≥ 5 cm bigger than the container on every side (≥ 10 cm wider and longer), measured at the tray floor; rim ≥ 2 cm ([WS-CON-01](../spec/06-water-safety.md)) |
| Support | Stake + trellis string + clips (tall plants) | — | Indeterminate plants need 1.5–2 m of vertical space |

Tools: hole saw or step drill, file or sandpaper, a marker, tape.

> **Standardize net pots:** one size in **every** bucket, one size in **every** box. Any plant then fits any lid of that type, so moving a plant to a new or upgraded container is lifting a net pot out of one lid and dropping it into the other.

> **Built today = addon-ready.** Addons reach the water from the top: exchanger and doser hoses go through the service port, and the extra `level_high` sensor clips to the outside wall. A simple bucket built now needs no rebuild for them. If you ever do swap containers: move the net pot, slide the probes out of their lid holders, and re-bind the node in the UI. Reservoir history and settings live on the server, not on the bucket.

## Lid layout
```
   Bucket lid (top view)                 Box lid (e.g. 2×3, ~12–13 cm pitch)
      ┌───────────────┐                ┌─────────────────────────┐
      │   ○ probe(s)  │                │                    ◎ SP │
      │  ┌─────────┐  │                │  ○      ○      ○        │
      │  │ net pot │  │                │                    · air│
      │  │ 140 mm  │  │                │  ○      ○      ○        │
      │  └─────────┘  │                │                    ○ pr │
      │ ◎ SP    · air │                └─────────────────────────┘
      └───────────────┘
   ◎ SP  = service port ~25 mm (drain siphon, refill funnel, later addon hoses)
   · air = airline hole ~6 mm (or run the airline through the service port)
   ○ pr  = probe holders: cable glands, drilled later when the electronics arrive
```
- **Net pot hole:** cut it a little smaller than the pot's rim, so the pot hangs by its lip. Test on a scrap or with a smaller cutter first.
- **No holes below the waterline.** That rule is what keeps this a low-risk system ([D13](../spec/00-overview.md)).
- Deburr every hole.
- **Stacked-box lid:** a shallow box from the same stacking series sits on the reservoir like a stacked crate, and the pots hang through holes in its floor. Lift it out by its handles with the pots in it. **Mark the water levels after assembly**, because the pot bottoms sit lower than under a flat lid. If the reservoir has open handle holes, tape them from the outside (light leak); they sit above MAX, so they're not a spill risk.

## Assembly
1. **Wash** the container and lid with water (no soap), then rinse with a weak HOCl dilution.
2. **Mark the levels** on the outside with tape and a marker:
   - **MAX:** ≥ 3 cm below the rim (never fill above it)
   - **SEEDLING:** water touches the bottom of the net pot (~1 cm into it)
   - **NORMAL:** 2–5 cm below the net pot (once the roots reach the water)
   - **LOW:** where you'd top up
   - **CRITICAL:** roots/stones exposed (the second level sensor, 01 §2)
3. **Air stones** on the floor, away from where the probes will hang. Airline out through its hole or the service port.
4. **Check valve** in every line. The **arrow points toward the air stone**, away from the pump.
5. **Air pump above the highest water line** (top shelf), on a foam pad.
6. Balance the airflow with the valves. You want a lively boil, not a jacuzzi. A shallow box needs less air than a deep bucket.

## Leak test before plants (WS-VER-01)
1. Container in its tray, on dry **paper towels**.
2. Fill to MAX with plain water, air running.
3. Wait **48 h** and check the towels and the tray. If they're dry, it passed.
4. While waiting: check that the pump is quiet at night, that no airline is kinked, and that nothing drips from the lid.

## Transplant
1. Mix the solution in a separate container ([03-maintenance.md § Mixing](03-maintenance.md#mixing-a-solution)): **EC 0.6–1.0**, pH 5.8–6.0.
2. Fill to the **SEEDLING** level, so the water touches the bottom of the net pot.
3. Put a 1–2 cm layer of rinsed pebbles in the net pot, set the rockwool cube on it, and fill pebbles around it up to the top of the cube. The pebbles block light.
4. Lid on, air on, light at ~35% (a starting point, see [04 § Light](04-crops.md#light)).
5. **Lower the water to NORMAL once the roots hang into the water** (usually 1–2 weeks). The air gap gives the upper roots oxygen.
6. Raise EC towards the crop's target over 1–2 weeks ([04-crops.md](04-crops.md)).

## Rack & light placement
- **Tall plants:** the lowest level (floor tray or bottom shelf), together under the strong `lg_main` hung from the light frame, **not under a rack shelf**. Plan to top or "lower and lean" indeterminate plants when they reach the frame ([04](04-crops.md#tall-plants)).
- **Short crops:** a shelf of their own with a small light ~20–30 cm above the plants. Anything on a shelf below another shelf needs its own light, because the shelf above blocks the main light.
- **Trays decide the space:** each container's tray is ≥ 5 cm bigger on every side, so plan the rack around the trays, not the containers (00 §2).
- **Light height (`lg_main`):** ~60–80 cm above seedlings, ~40–60 cm above established plants. Raise it if leaf tops bleach.
