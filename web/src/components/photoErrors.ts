import { PHOTO_LIMITS } from "@rhizel/shared";
import { ApiRequestError } from "../api/client";
import { strings } from "../strings";
import { errorText } from "./SaveForm";

/** The message for a file over the limit, or null when it is fine to send (the server checks again). */
export function photoSizeProblem(file: Blob): string | null {
  return file.size > PHOTO_LIMITS.maxBytes ? strings.photo.tooBig : null;
}

/**
 * What a failed photo upload says. The server answers a too-large file and an unreadable one in plain words; a
 * proxy in front may refuse a big file first (413, not our JSON), which says the same.
 */
export function photoErrorText(err: unknown): string {
  if (err instanceof ApiRequestError && err.status === 413) return strings.photo.tooBig;
  return errorText(err);
}
