import { z } from "zod";

/** The one rule for a login password. */
export const PASSWORD_MIN = 8;

const newPassword = z.string().min(PASSWORD_MIN, { message: `Use at least ${PASSWORD_MIN} characters` });

/** POST /api/auth/password: change the login password. */
export const PasswordChangeSchema = z.object({ current: z.string().min(1), password: newPassword });
export type PasswordChange = z.infer<typeof PasswordChangeSchema>;

/** POST /api/auth/recover: set a new password with a one-time code from the server's computer. */
export const PasswordRecoverSchema = z.object({ code: z.string().min(1).max(64), password: newPassword });
export type PasswordRecover = z.infer<typeof PasswordRecoverSchema>;
