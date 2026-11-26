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

export const FeedbackContextSchema = z.object({
  route: z.string().max(500),
  app_version: z.string().max(100),
  viewport: z.object({ w: z.number().int().min(1).max(10000), h: z.number().int().min(1).max(10000) }),
  dpr: z.number().min(0.5).max(8),
  theme: z.object({ resolved: z.enum(["light", "dark"]), appearance: z.enum(["system", "light", "dark"]) }),
  user_agent: z.string().max(500),
  console: z
    .array(
      z.object({
        at: z.iso.datetime(),
        level: z.enum(["error", "warn"]),
        message: z.string().max(FEEDBACK_LIMITS.consoleMessage),
      }),
    )
    .max(FEEDBACK_LIMITS.consoleEntries),
  capture_error: z.string().max(500).optional(),
});
export type FeedbackContext = z.infer<typeof FeedbackContextSchema>;

export const FeedbackInputSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  note: z.string().trim().min(1).max(FEEDBACK_LIMITS.note),
  context: FeedbackContextSchema,
});

export const FeedbackPatchSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("fixed"), fixed_note: z.string().trim().min(1).max(FEEDBACK_LIMITS.fixedNote) }),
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
