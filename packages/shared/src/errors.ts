import { z } from "zod";

export const API_ERROR_CODES = [
  "invalid_input",
  "not_found",
  "unauthorized",
  "forbidden",
  "conflict",
  "rate_limited",
  "send_failed",
  "internal",
  "too_large",
  "busy",
  "storage",
  /** A part of the stack isn't set up (the MQTT broker). */
  "unavailable",
  /** 409: another Rhizel on the same broker holds this external login; ask, then send `take_over: true` (MQ). */
  "held_elsewhere",
  /** 422: the camera gave no picture; `issues.reason` says why (CameraErrorReason). */
  "camera_failed",
  /** 410: the camera picture to save is no longer held. */
  "picture_gone",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    issues: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
