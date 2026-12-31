# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person at home who grows a mix of plants: houseplants in soil, plants in water, seedlings and cuttings, and a few hydroponic systems. Soil and hydro count equally. They run Rhizel on their own small home server, but the app itself should not feel technical.

They use it on a PC and on a phone. On the phone they are often standing next to the plants, with one hand free.

There is one user per install: no accounts, roles or sharing.

## Product Purpose

Rhizel tells the grower what needs care now and lets them log it in one tap. Everything else (plant histories, readings, propagation, supplies, costs, sensors) supports that.

It works when a normal day's visit takes under a minute: open it, see what is due, tick it off, close it. On many days nothing is due, and the app should make that clear just as fast.

It does more than most growers need on any one day, and more is planned. The hard part of this product is keeping it simple while it grows: someone opening it for the first time must not meet all of it at once, and someone who uses all of it must not have to look past it to water a plant.

The bar for ease is telling an assistant "I watered the monstera". If doing it in the app is harder than saying it, the app has failed.

## Positioning

One app for soil plants, water culture, propagation and hydroponic systems, running entirely on the grower's own server, with no cloud service or account. Water safety is built into the product and is never left to the network.

## Operating Context

- **Daily:** check Today, tick off care, sometimes add a note, photo or reading.
- **Now and then:** add or move plants, sow a batch, change water, mix nutrients, look back through a plant's history.
- **When something is wrong:** see the alert, open the system, act on it.
- Runs on the home network only; remote access goes through the grower's VPN. The app installs on a phone, stays readable offline and sends queued changes later.
- An assistant can read and log through the built-in MCP server. Its changes show in Activity.

## Capabilities and Constraints

- **Menu:** Today, Plants, Spaces and Propagate, plus the `+` quick log. Alerts, Safety, Activity, Gallery, Costs and Settings sit behind them.
- **Extras** are switched on and off in Settings: Costs, Supplies and wishlist, Sensor nodes, Assistants. Every screen must work with each of them off.
- **Water safety overrides everything** ([spec 06](docs/spec/06-water-safety.md)). Alerts, interlocks, stale readings and the tray-dry check never become less prominent.
- Sensor nodes are simulated until the hardware exists. Do not present them as shipping hardware.
- Screens must hold up with one plant and with many, with missing photos, with no data, while loading, offline and after an error.
- User-facing text lives in `web/src/strings/`. Fixed words: Spaces (not Places), Spots (not Sites), Kind (not Species), Variety (not Cultivar), Owned (not Got), Enabled / Disabled (not On / Off), `L` for litres.
- React and Vite. Light and dark mode both exist.

**Look:** the sage green, bold type and plain cards stay, and so do the six colour schemes. [DESIGN.md](DESIGN.md) describes them; the rules are in the [style guide](docs/spec/08-ui-style-guide.md). What a change has to keep down is how much is on screen at once.

## Brand Commitments

- The name Rhizel and the current leaf mark stay.
- The menu structure above stays.
- Voice: plain everyday words that say what to do ("Turn pot", "Nothing needed"). No internal names or codes on screen.

## Evidence on Hand

- Real screenshots with demo data: `docs/assets/screenshots/`. The preview image in the README is a mock-up, not a screenshot.
- Built-in plant profiles: `data/species/`.
- There are no testimonials, user counts, press quotes or benchmarks. Do not invent any.

## Product Principles

1. **What's due comes first.** Anything that delays seeing or ticking off today's care needs a strong reason.
2. **Quiet when all is well.** Nothing to do should look like nothing to do.
3. **Show less, reveal more.** The common action is visible; detail is one step away.
4. **Features earn no space by existing.** A new feature adds a task when something is due, a line when something is wrong, or a row in the details. It never adds a menu item, or a card that sits there with nothing to say.
5. **Safety is never decoration.** It stays plain, visible and true, even where that costs calm.
6. **Every plant counts the same.** A pothos in a pot gets the same care in the design as a hydroponic system.

## Accessibility & Inclusion

- Touch targets are at least 44 px on a phone.
- Text and controls stay readable in light and dark mode. State is never shown by colour alone.
- Reduced-motion settings are respected.
- No formal WCAG level has been set.
