import { z } from "zod";

export const FEEDBACK_CATEGORIES = ["broken", "looks", "awkward"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_STATUSES = ["open", "fixed"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_LIMITS = {
  maxBytes: 15 * 1024 * 1024,
  note: 4000,
  fixedNote: 2000,
  consoleEntries: 20,
  consoleMessage: 2000,
} as const;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Text Postgres can store: a lone UTF-16 surrogate becomes U+FFFD (jsonb refuses it) and NULs go (text refuses them). */
export function cleanFeedbackText(s: string): string {
  return s.replace(LONE_SURROGATE, "\uFFFD").replaceAll("\0", "");
}

/** A free-text string, cleaned before its other checks run. The type stays a plain string. */
const text = () => z.string().overwrite(cleanFeedbackText);

export const FeedbackFixedNoteSchema = text().trim().min(1).max(FEEDBACK_LIMITS.fixedNote);

export const FeedbackContextSchema = z.object({
  route: text().max(500),
  app_version: text().max(100),
  viewport: z.object({ w: z.number().int().min(1).max(10000), h: z.number().int().min(1).max(10000) }),
  dpr: z.number().min(0.5).max(8),
  theme: z.object({ resolved: z.enum(["light", "dark"]), appearance: z.enum(["system", "light", "dark"]) }),
  user_agent: text().max(500),
  console: z
    .array(
      z.object({
        at: z.iso.datetime(),
        level: z.enum(["error", "warn"]),
        message: text().max(FEEDBACK_LIMITS.consoleMessage),
      }),
    )
    .max(FEEDBACK_LIMITS.consoleEntries),
  capture_error: text().max(500).optional(),
});
export type FeedbackContext = z.infer<typeof FeedbackContextSchema>;

export const FeedbackInputSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  note: text().trim().min(1).max(FEEDBACK_LIMITS.note),
  context: FeedbackContextSchema,
});

export const FeedbackPatchSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("fixed"), fixed_note: FeedbackFixedNoteSchema }),
  z.object({ status: z.literal("open") }),
]);

export const FeedbackQuerySchema = z.object({ status: z.enum(FEEDBACK_STATUSES).optional() });

export type Feedback = {
  id: string;
  category: FeedbackCategory;
  note: string;
  status: FeedbackStatus;
  fixed_note: string | null;
  fixed_at: string | null;
  created_at: string;
  updated_at: string;
  context: FeedbackContext;
  image_url: string | null;
  thumb_url: string | null;
  width: number | null;
  height: number | null;
};
