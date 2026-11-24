import { covers, type Message } from "@hydrocore/shared";
import type { Config } from "../config.js";
import type { Executor } from "../places/service.js";
import { listTargets, sendToTarget } from "./channels.js";
import { sendPush } from "./push.js";

/** Per destination (Apprise target id, or "push"): "ok" or the error. */
export type DispatchResult = Record<string, "ok" | string>;

/** One message to every enabled destination whose topics cover it, in parallel; each result is saved as its status. */
export async function dispatch(db: Executor, config: Config, m: Message): Promise<DispatchResult> {
  const out: DispatchResult = {};
  const targets = config.appriseUrl
    ? (await listTargets(db)).filter((t) => t.enabled && covers(t.topics as string[], m.topic))
    : [];
  await Promise.all([
    ...targets.map((t) =>
      sendToTarget(db, config, t, m).then(
        () => {
          out[t.id] = "ok";
        },
        (err: Error) => {
          out[t.id] = err.message;
        },
      ),
    ),
    sendPush(db, config, m).then((r) => {
      if (r !== null) out.push = r;
    }),
  ]);
  return out;
}
