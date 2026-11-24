import { z } from "zod";

/** Every scope a key may one day carry; `api` and `plugin` arrive with MD. */
export const KEY_SCOPES = ["mcp", "api", "plugin"] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];
/** Scopes a key can be made with today. */
export const MB_KEY_SCOPES = ["mcp"] as const;

export const KeyCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(MB_KEY_SCOPES)).min(1).default(["mcp"]),
});
export type KeyCreateInput = z.infer<typeof KeyCreateSchema>;

/** GET /api/keys: a key without its secret. */
export type KeyView = {
  id: string;
  name: string;
  /** The 8 characters after `rz_`, to tell keys apart. */
  prefix: string;
  scopes: KeyScope[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};
/** POST /api/keys: the only time the full key is ever shown. */
export type KeyCreatedView = KeyView & { token: string };
