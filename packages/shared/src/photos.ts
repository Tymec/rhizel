import { NODE_ID_RE } from "@rhizel/protocol";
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
  "equipment",
  "node",
  "product",
  "guide",
] as const;
export type PhotoOwnerType = (typeof PHOTO_OWNER_TYPES)[number];

export const PHOTO_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  fullPx: 2048,
  thumbPx: 400,
  types: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
} as const;

/** A node's id is its own text ("rz-unit-a1b2c3"); everything else that owns photos has a uuid. */
export const isPhotoOwnerId = (type: PhotoOwnerType, id: string) =>
  type === "node" ? NODE_ID_RE.test(id) : z.uuid().safeParse(id).success;
export const PHOTO_OWNER_ID_MESSAGE = "That isn't an id of this kind of thing";

export const PhotoQuerySchema = z
  .object({ owner_type: z.enum(PHOTO_OWNER_TYPES), owner_id: z.string().max(100) })
  .refine((q) => isPhotoOwnerId(q.owner_type, q.owner_id), { path: ["owner_id"], message: PHOTO_OWNER_ID_MESSAGE });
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

// ------------------------------------------------------------------------------------------ gallery

/** What a gallery photo belongs to: notes and health issues count for their plant; receipts and packets stay out. */
export const GALLERY_KINDS = ["plant", "batch", "system", "vessel"] as const;
export type GalleryKind = (typeof GALLERY_KINDS)[number];

/** At most one of `kind` (all of a kind) and one thing (`plant`, `batch`, `system`, `vessel`). */
export const GalleryQuerySchema = z.object({
  kind: z.enum(GALLERY_KINDS).optional(),
  plant: z.uuid().optional(),
  batch: z.uuid().optional(),
  system: z.uuid().optional(),
  vessel: z.uuid().optional(),
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(60),
});
export type GalleryQuery = z.infer<typeof GalleryQuerySchema>;

/** `name` is empty when the thing is gone: the app shows the kind word instead. */
export type GalleryOwnerRef = { type: GalleryKind; id: string; name: string };
export type GalleryPhoto = Photo & { owner: GalleryOwnerRef };
export type GalleryPage = {
  photos: GalleryPhoto[];
  /** Photos matching the filter, not just this page. */
  total: number;
  /** Photos per month ("YYYY-MM", the user's time zone) for the months this page touches: whole-month counts. */
  months: Record<string, number>;
  next: string | null;
  /** The thing the page is filtered to, null for no filter or a kind. */
  filter_owner: GalleryOwnerRef | null;
};
export type GalleryOwner = GalleryOwnerRef & {
  count: number;
  newest_at: string;
  thumb_url: string;
  active: boolean;
};
export type GalleryOwners = { total: number; kinds: Record<GalleryKind, number>; owners: GalleryOwner[] };
