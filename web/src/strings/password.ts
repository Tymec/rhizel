import { PASSWORD_MIN } from "@rhizel/shared";

export const password = {
  current: "Current password",
  next: "New password",
  again: "New password again",
  tooShort: `Use at least ${PASSWORD_MIN} characters.`,
  differ: "The two new passwords aren't the same yet.",
  change: {
    submit: "Change password",
    note: `At least ${PASSWORD_MIN} characters. Other devices are logged out; this one stays logged in. Assistant keys keep working.`,
    saved: "Password changed",
    wrong: "That isn't the current password.",
  },
  recover: {
    link: "Forgot password?",
    title: "New password",
    sub: "You need to get at the computer that runs Rhizel.",
    run: "Run this where Rhizel is installed. It prints a code that works once, for 15 minutes.",
    /** The Docker image has node only at this path. */
    command: "docker compose exec server /nodejs/bin/node server/dist/scripts/recovery-code.js",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Couldn't copy. Select the text and copy it yourself.",
    type: "Type the code and a new password.",
    code: "Code",
    codeExample: "K7QF-2MXD-9RTA",
    submit: "Set password and log in",
    note: "Every other device is logged out.",
    wrong: "That code isn't right or has run out. Run the command again for a new one.",
  },
};
