import { randomBytes } from "node:crypto";
import type { Photo, PhotoOwnerType } from "@rhizel/shared";

/** What one upload link may do: one photo for one owner, as one key's assistant. */
export type PhotoTicket = {
  keyId: string;
  keyName: string;
  owner_type: PhotoOwnerType;
  owner_id: string;
  caption?: string;
  /** Why the assistant adds it: kept on the upload's activity entry. */
  reason?: string;
};

type Entry = PhotoTicket & { expires: number; busy: boolean; photo?: Photo };

/** What an upload starting now may do with its link. */
export type TicketTake =
  | { state: "ok"; ticket: PhotoTicket }
  /** Another upload on this link is still running. */
  | { state: "busy" }
  /** The photo is already stored: a resend (the answer got lost) gets the same one back. */
  | { state: "done"; photo: Photo }
  /** Unknown, expired or its key revoked. */
  | { state: "gone" };

/**
 * One-time upload links for `add_photo`, in memory: each is good for `ttlMs` and one stored photo. A refused
 * upload (not a photo, too big) gives it back, so the assistant can retry with the right file; a used link keeps
 * its photo until it expires, for a resend. At most `max` at a time (the oldest goes); a restart drops them all.
 */
export function createPhotoTickets(opts: { ttlMs?: number; max?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? 10 * 60_000;
  const max = opts.max ?? 100;
  const now = opts.now ?? Date.now;
  const tickets = new Map<string, Entry>();

  const sweep = () => {
    for (const [token, t] of tickets) if (t.expires <= now()) tickets.delete(token);
  };

  return {
    /** A new link's token and when it stops working. */
    issue(ticket: PhotoTicket): { token: string; expiresAt: Date } {
      sweep();
      while (tickets.size >= max) tickets.delete(tickets.keys().next().value!);
      const token = randomBytes(32).toString("base64url");
      const expires = now() + ttl;
      tickets.set(token, { ...ticket, expires, busy: false });
      return { token, expiresAt: new Date(expires) };
    },
    /** Starts an upload on the link: `ok` marks it in use until giveBack or finish. */
    take(token: string): TicketTake {
      sweep();
      const t = tickets.get(token);
      if (!t) return { state: "gone" };
      if (t.photo) return { state: "done", photo: t.photo };
      if (t.busy) return { state: "busy" };
      t.busy = true;
      const { expires: _e, busy: _b, photo: _p, ...ticket } = t;
      return { state: "ok", ticket };
    },
    /** Whether the link still works (not expired, its key not revoked): checked again right before storing. */
    live(token: string): boolean {
      sweep();
      return tickets.has(token);
    },
    /** The upload was refused: the link works again (until it expires). */
    giveBack(token: string): void {
      const t = tickets.get(token);
      if (t) t.busy = false;
    },
    /** The photo is stored: the link is used up, and a resend gets this photo. */
    finish(token: string, photo: Photo): void {
      const t = tickets.get(token);
      if (t) Object.assign(t, { busy: false, photo });
    },
    /** A revoked key's links stop working at once, also one with an upload running. */
    dropForKey(keyId: string): void {
      for (const [token, t] of tickets) if (t.keyId === keyId) tickets.delete(token);
    },
  };
}

export type PhotoTickets = ReturnType<typeof createPhotoTickets>;
