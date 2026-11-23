import type { Message } from "@hydrocore/shared";
import type { Config } from "../config.js";
import type { Executor } from "../places/service.js";
import { readChannels, sendOn } from "./channels.js";
import { sendPush } from "./push.js";

export type DispatchResult = Partial<Record<"gotify" | "discord" | "push", "ok" | string>>;

/** One message to every enabled channel, in parallel; each result is also saved as the channel's status. */
export async function dispatch(db: Executor, config: Config, m: Message): Promise<DispatchResult> {
  const rows = await readChannels(db);
  const out: DispatchResult = {};
  const jobs: Promise<void>[] = [];
  for (const c of ["gotify", "discord"] as const) {
    if (!rows[c]?.enabled) continue;
    jobs.push(
      sendOn(db, c, rows, m).then(
        () => void (out[c] = "ok"),
        (err: Error) => void (out[c] = err.message),
      ),
    );
  }
  jobs.push(
    sendPush(db, config, m).then((r) => {
      if (r !== null) out.push = r;
    }),
  );
  await Promise.all(jobs);
  return out;
}
