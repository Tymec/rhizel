# Changelog

## Coming next

- The Docker image now runs on `arm64` as well as `amd64`.
- Changing the timezone or a node's settings no longer stalls the app for about half a second per node.
- Tidier wording: sensors show names instead of internal ids, sentences no longer use long dashes, and alert titles say pH.
- Tidier screens: Latin names are upright, background glows and the harvest count-up are gone, names wrap on Spaces and Propagate, and seed batches sit as flat rows under matching group headings.
- A plant with harvests in fewer than 3 weeks no longer shows per week and best week, and its stage and day share one chip, and the Repotted chip is gone (History lists it).
- Node adoption wizard: blink a node's light to locate it, assign it to a rack, assign each sensor to a system, reservoir or rack, and run an optional live sensor-trigger check (WS-VER-01b). Use "Assign sensors" on the node page to change this anytime.
- Live calibration wizard for pH, EC and pot moisture probes with live stability feedback, calibration history, pen-check mismatch hints when a hand reading disagrees with a node, and probe/config-sync alerts.
- Status lights and quiet hours: pick colours per alert state in Settings › Nodes, set global or per-node quiet hours (critical alerts always show), blink or test a node's light, and tune chemistry intervals and TDS factors.
- Assistants can list node calibrations, blink or test a node's status light, assign a node's sensors (with confirmation), and change per-node intervals and status-light settings.
- Dedicated Safety page (desktop sidebar and pulsing phone shield icon) with rack safety-bus monitoring, per-node latch acknowledgement, 15-minute buzzer silence, bus-disagreement detection, and non-dismissible emergency banners.
- Timed Maintenance Mode for single trays, all T1 trays, or T2 containment (up to 4 h, 5-minute expiry warning with quick extend, automatic care logging, and floor sentinels permanently locked against muting), plus quick maintenance controls on covered systems and automatic pause of manual tray-check reminders once a verified leak probe covers a system.
- Guided Monthly Sensor Test wizard that tests one probe at a time in 10-minute test mode (keeping all other probes armed), confirms wet dips live, logs test history (included in exports and backups), and warns when any probe goes over 35 days untested.
- Simulated rack and bus-member nodes in Developer mode with end-to-end bus and fault triggers, plus read-only assistant safety tools (`get_safety_status`, `list_safety_tests`).

## 0.4.2 — 2026-12-01

- Node values on charts: tap a reading on a system or a sensor on a node page for 24 h, 7 d, 30 d or a year, with your plants' range, the alert limits, what you logged and your care on it.
- Targets per system: from your plants by default, or your own (and "Use the plants' range" to go back). Water temperature warns outside 15–24 °C and is urgent above 26 °C until you set your own. Air temperature and humidity alert only on limits you set; your plants' range shows on the chart.
- Alerts: water too warm or cold, air or humidity outside your own limits, a node offline, a battery low, a sensor gone quiet. They show on Today ("Needs a look"), on the system and node pages and in a new Alerts list; "Got it" says you've seen one.
- Notification categories per phone and service: Digest, Urgent (ignores quiet hours and repeats until you tap Got it), Warnings, Node health and Sensor tasks, each with a test. Phones and services that had Alerts get Urgent, Warnings and Node health.
- Node values now make the same pH, EC and top-up tasks a hand reading does, with the dose when the product is on your shelf.
- The app updates as values, alerts and tasks happen, without refreshing.
- Assistants can list and acknowledge alerts, read a sensor's chart and set a system's targets.
- Graduating seedlings asks where each one moves: a sprout still in its batch's own tray stays in the batch (keep counting it there). A plant graduated too early can be put back into its batch from the plant's More menu, with its photos; assistants can do it too after you confirm.
- Putting a plant back in its batch keeps its own reminders and finished tasks in Activity with its notes, and they show in the entry's details. Old Activity about the plant opens its batch; Activity about anything else that was removed no longer opens a missing page.
- A system or tray with nothing growing in it stops reminding you to water, top up or check it ("Paused while nothing grows here") until a plant or batch goes in, and then its reminders count from that day instead of showing as late at once. The tray-dry check and your own custom reminders keep going.
- Between releases the version reads like 0.4.1+4ca85c3 (the release it builds on and its commit), in Settings and in the side menu, and the Changelog heads this build's unreleased lines with it.
- Photos open large from a plant's picture or its history entry, with caption editing and two-tap delete; Settings › General adds a visual Photos fit setting (Fill, Fit, or Stretch).
- Desktop sidebar collapses to an icon-only rail (default on narrow desktop windows), switching themes cross-fades cleanly, and the sidebar slides in between the app and Settings.
- Time fields use wheels on phones and typed fields on a computer, the day picker applies on Done, and a rule task done today stays on Today marked "Done today".
- Plant More menu is a clean row list with a Track growth switch, a Settling in Start button, and care grouped by system, pot, or plant; Money so far starts with its breakdown collapsed.
- Feedback polish: flat room panels, skeletons on Today and equipment cards, dimmed reloads on Costs, no jump when toggling archived vessels, side-by-side receipts on wide screens, scrollable cost picker and dedicated Developer › Feedback page, one-tap backup path copy, and "Enabled/Disabled" wording.

## 0.4.1 — 2026-11-29

- Changes saved while offline sync again once you're back online, even if you tapped Try again while still offline.
- Opening a new container defaults to today in your Settings timezone, not the device's, around midnight.
- Settings › Money, Species and Product pages have even card padding again, and a product counted in pieces no longer leaves an empty cell on its page.
- Assistants can attach a photo file from your computer to a plant, seed batch or system: the full photo is uploaded straight from the file (not through the chat), without its location. Changing or deleting photos stays in the app.

## 0.4.0 — 2026-11-27

- Polished the whole interface on phone and desktop: 5 built-in dark & light color schemes in Settings › General, always-available Search in the desktop sidebar, single-column desktop Plants, Seeds and Shelf lists, cleaner aligned two-column detail pages (Plant, Room, System, Vessel, Product and Costs), framed steppers, required field markers, sharper empty states, and a cleaner login screen.
- Redesigned the phone bottom bar with a central + quick-log button (moving Settings to the top bar), renamed Places to Spaces and Wishlist Got to Owned, gave wide Settings a dedicated sidebar, and switched phone Developer feedback to shake-to-capture.

## 0.3.1 — 2026-11-27

- Settings › Money lists only the currencies in use today, the same on every device, with the common ones first (no more gold, palladium or long-gone currencies).

## 0.3.0 — 2026-11-27

- Equipment per room (lamps, pumps, fans and more, with watts and what each serves), a Shelf tab in Places for your products with a rough how-much-is-left, and an optional "What you used" on your logs, with doses worked out for a reservoir change.
- Self-hosting: the compose file runs the published image by default (pin a version with `RHIZEL_TAG`), and a build from source reports its real version instead of "dev".
- Costs: log what you buy (shop, date, lines, receipt photos) and split it across plants or places, put a price on seed packets, bottles, equipment and bought plants, count electricity from watts and hours at your price per kWh, and note what a harvest is worth. A Costs page shows this month, last month or any range, each plant shows what it cost and gave back (with a "Paying rent?" badge), and systems, vessels and rooms get a small money card.

## 0.2.1 — 2026-11-26

- The first time you open Rhizel after an update, it reloads itself once into the new version, so What's new shows right away.

## 0.2.0 — 2026-11-26

- Nodes: add a sensor node from Settings › Nodes (over Bluetooth on Android and computers, or with a setup code), attach it to a system, and see its readings there next to the ones you log, with its battery and when it was last online. A battery node's wake interval is set in the app.
- Developer mode adds simulated nodes and test systems to try it all before the hardware exists, plus a fault script for throwing bad values at them.
- The installed app's top and bottom phone bars match the app's background (and your light or dark choice) instead of showing green strips.
- When a phone doesn't ask about notifications, Rhizel now says where to allow them: an installed Rhizel app has its own switch in the phone's settings.
- Your seed packets live in Propagate › Seeds: what's left, how old they are, how well they came up, and sowing straight from a packet.
- The app works without a connection: what you last opened stays readable, and logs, readings, tasks, notes and photos wait on the phone and sync when it's back, without doubles.
- Turning on notifications for this device is a clear Turn on button, and it says what's wrong instead of saving forever when the browser hides its question.
- Rhizel backs itself up every night, and a new Rhizel can be restored from a backup in Settings › Data.
- Moving a plant you just added to its next stage no longer fails in the first hour or two after midnight.
- On a computer, the Plants and Propagate pages fit groups of different sizes into two columns without big empty gaps.
- A wishlist in Propagate for plants and seeds you'd like to get, with a "from" month for ones that have to wait, and one tap to add it as a seed packet or a plant once you have it.
- Developer mode: a feedback button that captures the screen, lets you circle or arrow the problem and saves it with a note; assistants can read it over MCP.

## 0.1.0 — 2026-11-24

- Rooms, racks and systems, each with its spot map, water-risk level and leak test.
- Plants from seed or shop to harvest: stages, moves, a journal, photos, health issues and harvest weights.
- Propagation: jars and trays, seed batches with sprout counts, and moving seedlings on.
- Care tasks on Today, learned watering intervals, readings that suggest a fix, and a daily digest with quiet hours.
- Notifications by web push or any Apprise service, and a heartbeat that tells you when the app goes quiet.
- Settling in, resting and display plants change their own care.
- Assistant keys and a built-in MCP endpoint, so Claude can check what's due and log care; every change shows in Activity.
- The version and this changelog in Settings, and a short note like this one after each update.
