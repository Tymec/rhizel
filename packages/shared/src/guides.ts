import { z } from "zod";
import type { ActorType } from "./activity.js";
import type { Photo } from "./photos.js";

/** What a guide can cover: exactly one thing. */
export const GUIDE_TARGETS = ["plant", "species", "location", "area", "system", "vessel", "equipment", "node"] as const;
export type GuideTarget = (typeof GUIDE_TARGETS)[number];

export const GUIDE_TITLE_MAX = 200;
export const GUIDE_BODY_MAX = 50_000;

/**
 * A photo in a guide's Markdown: `![caption](photo:<uuid>)`. Only the end of it is matched: looking for the caption
 * too would be slow on a long text full of `![`.
 */
const GUIDE_PHOTO = /\]\(photo:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)/gi;

/** The photo ids a guide's text refers to, lower case, each once, in the order they appear. */
export const guidePhotoIds = (body: string): string[] => [
  ...new Set([...body.matchAll(GUIDE_PHOTO)].map((m) => m[1]!.toLowerCase())),
];

export const GuideCoversInputSchema = z.object({
  type: z.enum(GUIDE_TARGETS),
  /** A uuid, except a species or node id. */
  id: z.string().min(1).max(200),
});
export type GuideCoversInput = z.infer<typeof GuideCoversInputSchema>;

const title = z.string().trim().min(1, "Give the guide a title").max(GUIDE_TITLE_MAX);
const body = z.string().max(GUIDE_BODY_MAX, "The text is too long");

export const GuideInputSchema = z.object({
  title,
  body: body.default(""),
  covers: GuideCoversInputSchema,
});
export type GuideInput = z.input<typeof GuideInputSchema>;

export const GuidePatchSchema = z.object({
  title: title.optional(),
  body: body.optional(),
  covers: GuideCoversInputSchema.optional(),
  /** The `updated_at` the writer saw; refused (409) when the guide changed since. */
  expected_updated_at: z.iso.datetime({ offset: true }).optional(),
});
export type GuidePatch = z.infer<typeof GuidePatchSchema>;

export const GuideQuerySchema = z
  .object({
    /** Title or text contains this, any case. */
    q: z.string().max(200).optional(),
    /** With for_id: the guides that reach this thing. */
    for_type: z.enum(GUIDE_TARGETS).optional(),
    for_id: z.string().min(1).max(200).optional(),
  })
  .refine((q) => !q.for_type === !q.for_id, { message: "Give for_type and for_id together" });
export type GuideQuery = z.infer<typeof GuideQuerySchema>;

export type GuideListItem = {
  id: string;
  title: string;
  /** `name` is null when the thing has been deleted; the guide stays and can be pointed somewhere else. */
  covers: { type: GuideTarget; id: string; name: string | null };
  created_at: string;
  updated_at: string;
  /** Who changed it last (or wrote it). */
  changed_by: { type: ActorType; label: string };
};

export type GuideView = GuideListItem & {
  body: string;
  /** The photos the text refers to that still exist, in the text's order. */
  photos: Photo[];
};

export const GUIDE_MESSAGES = {
  gone: "That guide is gone",
  noTarget: "That thing doesn't exist",
  changed: "This guide changed since you opened it. Load it again, then make your change.",
} as const;
