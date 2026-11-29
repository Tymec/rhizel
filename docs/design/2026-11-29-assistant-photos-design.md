# Photos through the assistant — design

> **Status:** Built · 2026-11-29 · a backlog feature next to MB (assistants) (released in 0.4.1) · Historical record: code and docs/spec are the source of truth.

## What it does

The grower tells the assistant "add this photo to the basil" and names a file on their computer. The assistant
attaches the original file to a plant, a seed batch or a system, the same as uploading it in the app: resized to
2048 px, a 400 px thumb, HEIC converted, EXIF orientation applied, the taken-at date kept, and **no metadata
stored** (no EXIF and no GPS). It shows in the owner's photos and in Activity under the key's name.

Only plants, batches and systems: those are what the grower photographs to follow a grow. Journal entries,
health issues, packets, purchases and vessels keep their photos in the app for now; adding one is a new owner in
`add_photo`'s list.

Changing captions and deleting photos stay app-only.

## The problem: the file is on the grower's computer

The MCP endpoint (`/mcp`) runs on the server, so it can't open a path on the grower's computer. Sending the
picture through the model as base64 would downscale it and fill the context. So the bytes go from the disk
straight to the server, over a one-time link:

1. The assistant calls **`add_photo`** with `path` (the file on the grower's computer), exactly one of `plant_id`,
   `batch_id` or `system_id`, and an optional `caption`. The path must be absolute and start with `/` (a relative
   path or `~` is refused: `~` isn't expanded inside quotes, and the command is for sh, bash or zsh on Linux or
   macOS).
2. The server checks that the owner exists and creates an **upload ticket**: a random 256-bit token, in memory,
   bound to the key, the owner and the caption, good for **10 minutes and one photo**. The tool answers with the
   `upload_url` (`PUBLIC_BASE_URL/mcp/photos/<token>`), a ready **`curl` command** for that path (quoted for the
   shell and for curl's `-F`), `expires_at` and the `owner`.
3. The assistant runs the command in its own shell (Claude Code has one). curl reads the file and sends it as
   multipart `file`. The server runs the same `processImage` and save as `POST /api/photos` and answers with the
   photo, as `GET /api/photos` lists it.

This needs an assistant that can run a command where the file is (a local client like Claude Code), with curl
7.76 or later (`--fail-with-body`, so a refusal prints the app's message). A chat-only client can't use it; the tool
description says so.

## The upload route

`POST /mcp/photos/:token`, outside `/api/`: no session cookie and no `Authorization` header. The token is the
credential. The proxy passes it with the rest of `/mcp`, and must allow photo-sized request bodies there
(deploy/README, reverse proxy).

- Unknown or expired token: 404 `That upload link isn't valid any more. Ask the assistant for a new one.`
- Revoking the key drops its links at once, also one with an upload running: the key is checked again, under a
  share lock, right before the photo is stored, so the upload gets the same 404 and nothing is stored.
- Same `Origin` check as `/mcp`.
- The owner is gone by the time the file comes: 400 `That photo's owner doesn't exist`.
- An unreadable or oversized file, no file, or any other form field: a 400. The ticket **stays valid** after a
  refused upload, so the assistant can retry with the right file. It's used up only when a photo is stored.
- A used link answers a resend (the answer got lost) with the same photo (200), until it expires, so a retry
  never stores it twice.
- Two uploads at once on one ticket: the second gets 409 `That photo is still uploading…` while the first runs.
- Runs as the key's assistant: Activity `photo.add` with the actor `assistant` and the key's name.
- Counts as a write for the backup lock, like every POST.
- The request log shows `/mcp/photos/…`, never the token.

Tickets live in memory (one server process); a restart drops them and the assistant asks for a new one. At most
100 tickets at a time (the oldest goes).

## Rule change

The standing rule "photos stay app-only" (spec 04; MB design §6, "Never exposed"; seed stash design, MCP)
becomes: **adding** photos to plants, batches and systems is allowed through the assistant. Changing captions and
deleting photos stay app-only.

## Tests

`server/test/mcp-photos.test.ts`, with real curl against the test server:

- `add_photo` gives a link + command; the upload stores the photo for a plant, a batch and a system; GPS and EXIF
  are not in the stored file; Activity is by the assistant; a resend gives back the same photo.
- File names with `'`, `"`, `\`, `;`, `,`, a leading `-`, spaces and non-ASCII all upload.
- Exactly one owner id; relative, `~` and Windows paths refused; an unknown owner refused at the tool; an owner gone
  at upload time refused at the route.
- Not multipart, no file, an extra field, over 25 MB: 400, and the link still works afterwards.
- A second upload while one runs: 409; revoking the key mid-upload: 404 and nothing stored; an unknown token: 404;
  a foreign `Origin`: 403.
- The ticket store on its own: expiry, busy, give back, the stored photo kept, the cap, revoke; the log never
  holds a token.
