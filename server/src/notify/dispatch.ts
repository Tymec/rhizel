import type { Message, Topic } from "@rhizel/shared";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { listTargets, sendToTarget } from "./channels.js";
import { sendPush, wants } from "./push.js";

/** Per destination (Apprise target id, or "push"): "ok" or the error. */
export type DispatchResult = Record<string, "ok" | string>;

/**
 * One message to every enabled destination whose topics cover it, in parallel; each result is saved as its status.
 * `unless`: leaves out the destinations that get this topic too, because another message already tells them.
 */
export async function dispatch(db: Executor, config: Config, m: Message, unless?: Topic): Promise<DispatchResult> {
  const out: DispatchResult = {};
  const targets = config.appriseUrl
    ? (await listTargets(db)).filter((t) => t.enabled && wants(t.topics as string[], m, unless))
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
    sendPush(db, config, m, { unless }).then((r) => {
      if (r !== null) out.push = r;
    }),
  ]);
  return out;
}
