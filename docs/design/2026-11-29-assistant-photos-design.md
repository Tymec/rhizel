# Photos through the assistant — design

Status: approved 2026-11-29 (owner's go), built on `feat/mcp-photos`.

## What it does

The grower tells the assistant "add this photo to the basil" and names a file on their computer. The assistant
attaches the original file to a plant, a seed batch or a system, the same as uploading it in the app: resized to
2048 px, a 400 px thumb, HEIC converted, EXIF orientation applied, the taken-at date kept, and **no metadata
stored** (no EXIF and no GPS). It shows in the owner's photos and in Activity under the key's name.

Deleting or editing photos stays app-only.

## The problem: the file is on the grower's computer

The MCP endpoint (`/mcp`) runs on the server, so it can't open a path on the grower's computer. Sending the
picture through the model as base64 would downscale it and fill the context. So the bytes go from the disk
straight to the server, over a one-time link:

1. The assistant calls **`add_photo`** with `path` (the file on the grower's computer), exactly one of `plant_id`,
   `batch_id` or `system_id`, and an optional `caption`.
2. The server checks that the owner exists and creates an **upload ticket**: a random 256-bit token, in memory,
   bound to the key, the owner and the caption, good for **10 minutes and one photo**. The tool answers with the
   `upload_url` (`PUBLIC_BASE_URL/mcp/photos/<token>`) and a ready **`curl` command** for that path, with the path
   quoted for the shell.
3. The assistant runs the command in its own shell (Claude Code has one). curl reads the file and sends it as
   multipart `file`. The server runs the same `processImage` and save as `POST /api/photos` and answers with the
   photo (id, size, taken_at, urls).

This needs an assistant that can run a command where the file is (a local client like Claude Code). A chat-only
client can't use it; the tool description says so.

## The upload route

`POST /mcp/photos/:token`, outside `/api/`: no session cookie and no `Authorization` header. The token is the
credential. The proxy already passes `/mcp` through.

- Unknown, expired or used token: 404 `That upload link isn't valid any more. Ask the assistant for a new one.`
- The key behind the ticket was revoked since: 404 the same (checked on upload).
- Same `Origin` check as `/mcp`.
- The owner was deleted in the meantime: 400 `That photo's owner doesn't exist`.
- An unreadable or oversized file: the app's own 400s. The ticket **stays valid** after a refused upload, so the
  assistant can retry with the right file. It's used up only when a photo is stored.
- Two uploads at once on one ticket: the second gets the 404 while the first is in progress.
- Runs as the key's assistant: Activity `photo.add` with the actor `assistant` and the key's name.
- Counts as a write for the backup lock, like every POST.

Tickets live in memory (one server process); a restart drops them and the assistant asks for a new one. At most
100 tickets at a time (the oldest goes).

## Rule change

The standing rule "photos stay app-only" (spec 04, memory `mcp-destructive-tools`) becomes: **adding** photos is
allowed through the assistant. Changing captions and deleting photos stays app-only.

## Tests

- `add_photo` gives a link + command; the upload stores the photo for a plant, a batch and a system; GPS and EXIF
  are not in the stored file; Activity is by the assistant.
- One ticket = one photo; a refused upload keeps it; an expired or revoked-key ticket is 404; exactly one owner id
  is required; an unknown owner is refused at the tool; the path is quoted for the shell (`'` in the name).
