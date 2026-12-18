import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PASSIVE_POT_TYPES, type PotType } from "@rhizel/shared";
import { makeApi, type SimApi, type SimView } from "./api.js";
import { type Action, bodyFor, parseScenario, parseValue, runScenario } from "./scenario.js";

const HELP = `pnpm sim: throw faults at Rhizel's simulated nodes (developer mode).

Set RHIZEL_URL (e.g. https://rhizel.example.internal) and RHIZEL_KEY (an assistant key with the dev scope,
made in Settings › Assistants with developer mode on).

  pnpm sim list
  pnpm sim add unit|pot [soil_pot|hydroculture|kratky|water_culture]
  pnpm sim remove <node>
  pnpm sim set <node> <entity> <value> [--for 10m] [--quality fault]
  pnpm sim drift <node> <entity> <per-hour>
  pnpm sim drop <node> <entity> [--for 30m]          the sensor goes silent
  pnpm sim offline <node> [--for 5m]                  no goodbye: its LWT fires (pot: misses wakes)
  pnpm sim online <node>
  pnpm sim wake <node>                                a pot node wakes now
  pnpm sim press <node>                               a pot node's button, pressed now (it wakes at once)
  pnpm sim raw <node> <topic-suffix> '<payload>'     send anything, e.g. e/ph/state '{"val":"x"}'
  pnpm sim reset <node>                               clear every fault
  pnpm sim run <scenario.yaml> <node>…                timed steps; Ctrl-C resets what it changed

Scenarios: server/src/scripts/sim/scenarios/`;

function options(args: string[]) {
  const rest: string[] = [];
  const o: Record<string, string> = {};
  for (let i = 0; i < args.length; i++)
    if (args[i]!.startsWith("--")) o[args[i]!.slice(2)] = args[++i] ?? "";
    else rest.push(args[i]!);
  return { rest, o };
}

function describe(s: SimView): string {
  const faults = [
    ...Object.entries(s.overrides).map(([e, v]) =>
      v.drop ? `${e} silent` : `${e} = ${v.value ?? "…"}${v.quality ? ` (${v.quality})` : ""}`,
    ),
    ...Object.entries(s.drift).map(([e, v]) => `${e} drifts ${v}/h`),
    ...(s.offline_until ? [`offline until ${s.offline_until.slice(11, 16)}`] : []),
  ];
  return `${s.id}  ${s.kind}  ${s.running ? "running" : "stopped"}${faults.length ? `  ${faults.join(", ")}` : ""}`;
}

const USAGE: Record<string, string> = {
  set: "set <node> <entity> <value>",
  drift: "drift <node> <entity> <per-hour>",
  drop: "drop <node> <entity>",
  offline: "offline <node>",
  online: "online <node>",
  wake: "wake <node>",
  press: "press <node>",
  raw: "raw <node> <topic-suffix> <payload>",
  reset: "reset <node>",
};
const ARGS: Record<string, string[]> = {
  set: ["entity", "value"],
  drift: ["entity", "per_hour"],
  drop: ["entity"],
  raw: ["suffix", "payload"],
};

/** One command; `say` prints. Throws an Error with a plain message for any mistake. */
export async function runCommand(argv: string[], api: SimApi, say: (s: string) => void): Promise<void> {
  const [cmd, ...args] = argv;
  const { rest, o } = options(args);
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
      return say(HELP);
    case "list": {
      const sims = await api.list();
      return say(sims.length ? sims.map(describe).join("\n") : "No simulated nodes. Add one: pnpm sim add unit");
    }
    case "add": {
      const usage = `usage: pnpm sim add unit|pot [${PASSIVE_POT_TYPES.join("|")}]`;
      if (rest[0] !== "unit" && rest[0] !== "pot") throw new Error(usage);
      const potType = rest[1] as PotType | undefined;
      if (potType !== undefined && (rest[0] !== "pot" || !PASSIVE_POT_TYPES.includes(potType))) throw new Error(usage);
      return say(`Added ${(await api.add(rest[0], potType)).id}. Attach it to a test system in the app.`);
    }
    case "remove":
      if (!rest[0]) throw new Error("usage: pnpm sim remove <node>");
      await api.remove(rest[0]);
      return say(`Removed ${rest[0]}.`);
    case "run": {
      const [file, ...nodes] = rest;
      if (!file) throw new Error("usage: pnpm sim run <scenario.yaml> <node>…");
      // pnpm runs the script in server/: resolve the path from where `pnpm sim` was typed (the repo root, usually).
      const steps = parseScenario(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), "utf8"), nodes);
      let touched = new Set<string>(steps.map((s) => s.node));
      const stop = async () => {
        for (const n of touched) await api.call(n, "reset", {}).catch(() => {});
        say("Stopped; faults cleared.");
        process.exit(130);
      };
      process.once("SIGINT", () => void stop());
      touched = await runScenario(steps, api, undefined, say);
      return say("Scenario done.");
    }
    default: {
      if (!(cmd in USAGE)) throw new Error(`Unknown command "${cmd}". pnpm sim --help`);
      const names = ARGS[cmd] ?? [];
      const [node, ...vals] = rest;
      if (!node || vals.length < names.length) throw new Error(`usage: pnpm sim ${USAGE[cmd]}`);
      const fields: Record<string, unknown> = Object.fromEntries(names.map((n, i) => [n, vals[i]]));
      if (cmd === "set") fields.value = parseValue(String(fields.value));
      if (o.for) fields.for = o.for;
      if (o.quality) fields.quality = o.quality;
      return say(describe(await api.call(node, cmd, bodyFor(cmd as Action, fields))));
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.RHIZEL_URL;
  const key = process.env.RHIZEL_KEY;
  const argv = process.argv.slice(2);
  if (argv[0] !== "--help" && argv[0] !== "help" && argv.length && (!url || !key)) {
    console.error("Set RHIZEL_URL and RHIZEL_KEY (an assistant key with the dev scope). pnpm sim --help");
    process.exit(2);
  }
  runCommand(argv, makeApi(url ?? "", key ?? ""), (s) => console.log(s)).catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
