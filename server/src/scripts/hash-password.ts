/** Usage: echo -n 'my password' | pnpm -F @hydrocore/server hash-password */
import { text } from "node:stream/consumers";
import { hashPassword } from "../auth/password.js";

const input = (await text(process.stdin)).replace(/\r?\n$/, "");
if (!input) {
  console.error(
    'Pipe the password on stdin, e.g. `read -s PW; echo -n "$PW" | pnpm -F @hydrocore/server hash-password`',
  );
  process.exit(1);
}
console.log(await hashPassword(input));
