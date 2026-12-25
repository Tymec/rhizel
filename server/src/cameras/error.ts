import { CAMERA_ERROR_MESSAGES, type CameraErrorReason } from "@rhizel/shared";
import { HttpError } from "../errors.js";

/** No picture from a camera, and why. Its message is fixed text: never the address, the login or a camera's words. */
export class CameraError extends HttpError {
  /** `live`: its live video address is at fault, where a picture address was asked too. */
  constructor(
    readonly reason: CameraErrorReason,
    live = false,
  ) {
    super(422, "camera_failed", CAMERA_ERROR_MESSAGES[reason], { reason, ...(live && { live }) });
  }
}
