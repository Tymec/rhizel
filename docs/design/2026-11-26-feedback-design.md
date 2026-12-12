# Feedback (developer mode)

> **Status:** Built · 2026-11-26 · a developer-mode feature (released in 0.2.0) · Historical record: code and docs/spec are the source of truth.

A check on a real Android phone and iPhone is still pending.

Since 0.4.0 the phone has no floating button: shake to capture, or Settings › Developer › Send feedback (08 §3.1).

## Why

While using the app, the developer keeps spotting things that are broken, look off or feel awkward, and they get
lost between noticing and fixing. Feedback makes capturing one a single tap: a picture of the screen, a circle or
arrow on the problem, a short note. It is stored in the app, with the context a fix needs, and an assistant can
read it straight from the running instance over MCP ("look at the feedback"), fix it and mark it fixed.

**Goals:**
- A floating feedback button on every screen while developer mode is on.
- Tapping it captures the visible screen, opens a sheet to draw on it (pen, arrow, undo, redo), pick a category
  and write a note, and saves it.
- Context saved automatically: route, app version, viewport, device pixel ratio, theme, user agent, time and the
  last console errors.
- Status open / fixed, with a fixed note.
- A plain list in Settings › Developer: open first, then fixed; open one to see the image and context, mark fixed
  or reopen, delete.
- MCP tools: list feedback, get one with its image, mark one fixed.
- Kept in its own folders on web and server, so it can be removed (or reworked for public use) cleanly.
- Included in backup and export, with a restore test.

**Non-goals (for now):**
- Blurring inputs (a toggle in the sheet) and a blur box tool. Both are left for later: today the
  screenshots stay on the developer's own server.
- Sending feedback anywhere else (a GitHub issue, a reporting service). See "Later".
- Replacing names in the screenshot with generic ones (hard to do reliably, leaks when a spot is missed, hides
  length-related layout bugs).
- Text boxes, shapes other than the arrow, colour choice, moving or resizing marks.
- Several images per item, full-page (scrolled) capture.
- An offline queue. Saving needs the server; offline the sheet says so.
- A gallery of every image in the app (a separate feature).

**Anti-goals:**
- Feedback images appearing among plant, system or packet photos, in galleries, recent photos or search.
- The button covering something it can't get out of the way of, or showing up in its own screenshot.
- Anything showing or running for a grower with developer mode off (the button, the console catcher).
- A capture failure losing the note.

## Approaches considered

**Capturing the screen**
- **(picked) `modern-screenshot`.** Clones the DOM into an SVG `foreignObject` and lets the browser draw it, so the
  browser's own CSS engine decides the look. Handles `color-mix()` (used across the app's styles), embeds the
  self-hosted Manrope font, small and maintained. Works in Chrome/Edge/Firefox on desktop and Android; on iOS
  Safari it works with known quirks (images missing on a first pass, which the library's double render covers;
  `backdrop-filter` and some `filter`s aren't drawn, which the app doesn't use).
- Rejected: **`html2canvas`.** Re-implements CSS rendering itself and doesn't understand `color-mix()`, so colours
  come out wrong, which defeats "Looks off" reports.
- Rejected: **`html-to-image`.** Same technique as the pick (which forked from it), slower and less maintained.
- Not possible: **`getDisplayMedia`.** Not available on Android Chrome.

**Drawing**
- **(picked) A plain `<canvas>` with a stroke list.** Each pen line or arrow is one entry; undo and redo move a
  pointer through the list and redraw. Saving flattens screenshot + strokes into one PNG. Pointer events cover
  touch and mouse on every current browser; `touch-action: none` on the picture's frame keeps the page from
  scrolling or zooming while drawing or pinching. No dependency, ~150 lines.
- Rejected: **a drawing library (Fabric.js, Konva).** ~300 KB for selecting, moving and resizing marks, none of
  which is wanted.

**Where the button lives**
- **(picked) A small floating button**, bottom corner above the nav on phone and bottom right on PC, on every
  screen including over open sheets and dialogs. Left out of the capture.
- Rejected: a nav or header item (unreachable while a sheet or dialog is open, so bugs inside sheets can't be
  reported); a gesture (invisible, easy to forget).

**Where the image is stored**
- **(picked) Its own table and folder**: a `feedback` row holds its image path; the file is
  `<photo dir>/feedback/<id>.png` (+ `<id>.thumb.webp`), on the same disk as photos so it shares the volume and
  backups. PNG keeps text and marks sharp.
- Rejected: a `photo` row with `owner_type = "feedback"`. It would put screenshots in the photo pipeline (JPEG,
  blurry text) and every photo query would have to exclude them.

## The flow

1. **Button.** Developer mode on → a round button (pencil-on-speech-bubble icon) floats bottom right, above the
   bottom nav on phone. It sits above sheets and dialogs (highest z-index) so it's always reachable.
2. **Capture.** Tap → the button hides itself (`data-feedback-ignore`, filtered out of the clone) and the visible
   viewport is rendered at the device pixel ratio: `documentElement`, clipped to the current scroll position and
   `innerWidth × innerHeight`. A short "Taking the picture…" state on the button covers the ~0.5 s it takes.
3. **Sheet.** Opens full screen on phone (the image needs the room), as a wide dialog on PC:
   - **Image** with the drawing layer on top, scaled to fit. It can be zoomed up to 8 times the fitted size, and
     then scrolls inside its frame: on PC with the Zoom out / Zoom in / Fit buttons at the end of the tool row,
     the `+` / `-` / `0` keys or Ctrl/Cmd + wheel (around the pointer), on a phone with two fingers (pinch to zoom,
     move both to pan; one finger still draws, and only when it starts on the picture). A pinch that starts beside
     a fitted picture zooms the picture, never the page. Zoomed, the frame is a labelled region in the tab order,
     so the arrow keys can scroll it. Marks are kept in the picture's own pixels, so zoom and scroll never move them.
   - **Tools:** Pen (default), Arrow, Undo, Redo. Pen draws a smoothed freehand line; Arrow is drag from tail to
     tip with a filled head.
   - **Category**, one required pick: **Broken** (doesn't work, errors, wrong data), **Looks off** (layout,
     spacing, colour, clipped text), **Awkward** (works, but clunky, confusing or too many taps).
   - **Note**, required, multi-line.
   - **Save** / **Cancel**. Cancel with marks or text asks "Discard this feedback?".
4. **Save.** Uploads the flattened PNG + fields + context; a toast says "Feedback saved". Fails → the sheet stays
   open with the error, nothing is lost.

**Phone layout:** image on top (most of the screen), a tool row under it, then category chips, note and Save
(the sheet scrolls; the image doesn't scroll while drawing).
**PC layout:** image on the left, a right column with category, note and Save; tools above the image.

**Keys (PC):** Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo, Esc closes (asking when there's something to
lose), Ctrl/Cmd+Enter saves, `+` / `-` zoom the picture and `0` fits it (with Ctrl they stay the browser's page
zoom). Shortcuts are ignored while typing in the note, except Esc and Ctrl/Cmd+Enter.

**Mark colour:** worked out from the current theme. Of a small set of strong colours (red, magenta, amber), pick
the one with the highest contrast against the theme's background and accent. Every stroke also gets a thin
outline in the opposite tone (dark on light themes, light on dark), so it stays visible over photos and cards.
Stroke widths scale with the image so they look the same on phone and PC.

**Capture failure:** the sheet still opens, with "Couldn't take the picture" in place of the image; category and
note still work, and the save carries the capture error in the context.

## Context

Saved with every item, without asking:
- `route` (path + query), `app_version` (the running build's version), `viewport` (CSS px), `dpr`, `theme`
  (the resolved light/dark and the appearance setting: system/light/dark), `user_agent`, `created_at`.
- `console`: the last 20 errors and warnings, each with time, level and message (stack trimmed to a few lines).
  Collected by a small catcher (`window` `error` and `unhandledrejection`, plus a wrap of `console.error` /
  `console.warn`) that starts only while developer mode is on and stops when it's turned off. A ring buffer in
  memory, never sent on its own.
- `capture_error` when the picture couldn't be taken.

## Server

- **Table `feedback`:** `id`, `category` (`broken` | `looks` | `awkward`, check constraint), `note`, `status`
  (`open` | `fixed`), `fixed_note` (nullable), `fixed_at` (nullable), `image` and `thumb` (relative paths,
  nullable when the capture failed), `width`, `height`, `context` (jsonb), `created_at`, `updated_at`. One
  forward-only migration; a new table, so nothing to backfill.
- **Routes** (`/api/feedback`, behind the usual auth):
  - `POST` multipart: the PNG (optional) + a JSON field with category, note and context. Refused (403) while
    developer mode is off. The server checks it's a PNG within a size cap, writes it atomically and makes the
    thumbnail with sharp; files are removed if the insert fails (same pattern as photos).
  - `GET` list (open first, newest first; `status` filter), `GET /:id`, `GET /:id/image?size=full|thumb`.
  - `PATCH /:id`: `status` + `fixed_note` (mark fixed with a note, or reopen, which clears both).
  - `DELETE /:id`: removes the row, then the files.
  - Reads, patch and delete work regardless of developer mode, so old items can still be handled after it's
    turned off.
- **Backup / export:** `feedback` is added to `EXPORT_TABLES` and the backup data; the backup archive also packs
  the feedback image files (it packs only `photo` files today) and restore puts them back. Restore test included.
- **No Activity entries.** Feedback is developer bookkeeping, not grow history.

## MCP

- `list_feedback` (status filter, default open): id, category, note, status, route, created_at.
- `get_feedback` (id): every field and the context as text, plus the image as an MCP image content block (the
  full PNG, scaled down to at most ~1600 px on the long side to keep it light).
- `mark_feedback_fixed` (id, fixed_note): sets fixed. Reopening and deleting stay in the app.
- Not destructive, so no elicitation. The server instructions get one line on what feedback is for.

## Web

- `web/src/feedback/`: the button, the capture, the drawing canvas, the sheet, the console catcher, queries,
  strings. Mounted once in the app shell when developer mode is on.
- Settings › Developer gets a **Feedback** group above the simulated nodes: open count, the list (thumbnail,
  category, first line of the note, route, age), and a detail view with the full image, note, context
  (collapsed), and Mark fixed (asks for the fixed note) / Reopen / Delete (asks).
- New dependency: `modern-screenshot` (web only).

## Testing

- Server: create (with and without an image, refused with developer mode off, bad file refused, files cleaned up
  on a failed insert), list order and filter, patch fix/reopen, delete removes files, image route, backup +
  restore round-trip with feedback images, MCP tools including the image block.
- Web: stroke list (undo/redo, a new stroke after undo drops the redo tail), arrow geometry, colour pick by
  contrast, the console ring buffer, the sheet's required fields and discard prompt, the keys.
- Real browsers: capture checked in Chrome and Firefox on desktop and on an Android phone, and in Playwright's
  WebKit as an approximation of iOS Safari (no real iOS device to hand).

## Later

- **Report to the project:** a "send to the Rhizel project" option that opens a pre-filled GitHub "new issue"
  page (title, category, context) and downloads the marked-up image for the user to attach. Never a token in the
  app, never sent in the background. Saving locally stays.
- **Blur inputs toggle** in the sheet: two renders (inputs blurred / not) and the toggle swaps them; only the shown
  one is saved.
- **Blur box tool:** drag a rectangle to pixelate anything private.

## Left to the builder

- Exact icon, button size and offset (must clear the bottom nav and safe areas).
- The capture options (`scale`, font embedding, filter for `data-feedback-ignore`), the PNG size cap, thumbnail
  size.
- Stroke smoothing, widths and arrowhead size.
- The exact colour set for the contrast pick.
