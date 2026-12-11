import { z } from "zod";

export const PHOTO_OWNER_TYPES = [
  "plant",
  "system",
  "vessel",
  "batch",
  "journal",
  "health_issue",
  "packet",
  "purchase",
] as const;
export type PhotoOwnerType = (typeof PHOTO_OWNER_TYPES)[number];

export const PHOTO_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  fullPx: 2048,
  thumbPx: 400,
  types: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
} as const;

export const PhotoQuerySchema = z.object({ owner_type: z.enum(PHOTO_OWNER_TYPES), owner_id: z.uuid() });
export const PhotoPatchSchema = z.object({ caption: z.string().trim().max(500).nullable() });

export type Photo = {
  id: string;
  owner_type: PhotoOwnerType;
  owner_id: string;
  taken_at: string;
  caption: string | null;
  /** The plant's name when undo graduation moved this photo to its batch; null otherwise. */
  moved_from: string | null;
  width: number;
  height: number;
  full_url: string;
  thumb_url: string;
};
