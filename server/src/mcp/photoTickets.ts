import { randomBytes } from "node:crypto";
import type { PhotoOwnerType } from "@rhizel/shared";

/** What one upload link may do: one photo for one owner, as one key's assistant. */
export type PhotoTicket = {
  keyId: string;
  keyName: string;
  owner_type: PhotoOwnerType;
  owner_id: string;
  caption?: string;
};

type Entry = PhotoTicket & { expires: number; busy: boolean };

/**
 * One-time upload links for `add_photo`, in memory: each is good for `ttlMs` and one stored photo. A refused
 * upload (not a photo, too big) gives it back, so the assistant can retry with the right file. At most `max`
 * at a time (the oldest goes); a restart drops them all.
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
    /** The ticket for an upload starting now; none if unknown, expired or another upload is using it. */
    take(token: string): PhotoTicket | undefined {
      sweep();
      const t = tickets.get(token);
      if (!t || t.busy) return undefined;
      t.busy = true;
      const { expires: _e, busy: _b, ...ticket } = t;
      return ticket;
    },
    /** The upload was refused: the link works again (until it expires). */
    giveBack(token: string): void {
      const t = tickets.get(token);
      if (t) t.busy = false;
    },
    /** The photo is stored: the link is used up. */
    finish(token: string): void {
      tickets.delete(token);
    },
    /** A revoked key's links stop working at once. */
    dropForKey(keyId: string): void {
      for (const [token, t] of tickets) if (t.keyId === keyId) tickets.delete(token);
    },
  };
}

export type PhotoTickets = ReturnType<typeof createPhotoTickets>;
