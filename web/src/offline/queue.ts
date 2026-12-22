import { IDEMPOTENCY_HEADER } from "@rhizel/shared";
import { onlineManager } from "@tanstack/react-query";
import { ApiRequestError, apiFetch, serverNow } from "../api/client";
import { current, enqueue, list, type OutboxEntry } from "./outbox";
import { kick, SEND_TIMEOUT } from "./sender";

/** What a queued write answers instead of the server's reply. */
export type Queued = { queued_id: string };
export const isQueued = (r: unknown): r is Queued =>
  typeof r === "object" && r !== null && typeof (r as Queued).queued_id === "string";

export type Send = {
  path: string;
  body?: Record<string, unknown>;
  photo?: Blob;
  label: string;
  task?: OutboxEntry["task"];
  after?: string;
  /** Keep these tasks off the lists while it waits. */
  hides?: string | string[];
  /** Show this on a timeline while it waits. */
  placeholder?: OutboxEntry["placeholder"];
};

const now = () => serverNow().toISOString();

/**
 * A write that may wait (design: offline queue): online, with nothing else waiting, it goes now with a one-time
 * key; offline, behind other waiting changes (sync keeps the order they were made in), or when the connection drops
 * or hangs on the way, it goes into the outbox under that same key, so a reply that got lost can't make a second row
 * when it's resent. Any other error is thrown as usual.
 */
export async function sendOrQueue<T>(s: Send): Promise<T | Queued> {
  const id = crypto.randomUUID();
  const at = typeof s.body?.at === "string" ? s.body.at : now();
  const behind = current().some((e) => e.state !== "failed") || (await list()).some((e) => e.state !== "failed");
  if (onlineManager.isOnline() && !behind) {
    const headers = { [IDEMPOTENCY_HEADER]: id };
    try {
      if (s.photo) {
        const form = new FormData();
        for (const [k, v] of Object.entries(s.body ?? {})) if (v !== undefined && v !== "") form.set(k, String(v));
        form.set("taken_at", at);
        form.set("file", s.photo);
        return await apiFetch<T>(s.path, { method: "POST", body: form, headers, timeoutMs: SEND_TIMEOUT.photoMs });
      }
      return await apiFetch<T>(s.path, { method: "POST", json: s.body ?? {}, headers, timeoutMs: SEND_TIMEOUT.ms });
    } catch (err) {
      if (!(err instanceof ApiRequestError && err.code === "network")) throw err;
    }
  }
  await enqueue({
    id,
    method: "POST",
    path: s.path,
    body: s.body,
    photo: s.photo,
    at,
    label: s.label,
    task: s.task,
    after: s.after,
    hides: s.hides,
    placeholder: s.placeholder,
  });
  if (onlineManager.isOnline()) kick();
  return { queued_id: id };
}

/** The queued note a photo belongs to, if its note hasn't synced yet. */
export async function queuedNoteFor(ownerType: string, ownerId: string): Promise<string | undefined> {
  if (ownerType !== "journal") return undefined;
  return (await list()).find((e) => e.path.endsWith("/journal") && (e.body as { id?: string })?.id === ownerId)?.id;
}
