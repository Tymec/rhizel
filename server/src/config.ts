import { fileURLToPath } from "node:url";
import { type BuildInfo, parseDescribe } from "@rhizel/shared";

export type Config = {
  databaseUrl: string;
  port: number;
  publicBaseUrl: string;
  trustProxy: boolean;
  sessionSecret: string;
  passwordHash: string;
  photoDir: string;
  speciesDir: string;
  /** Grow guides and specs the MCP endpoint serves as resources (<repo>/docs; /app/docs in the image). */
  docsDir: string;
  webDist?: string;
  /** Default only: the timezone setting wins once the user sets it in Settings. */
  timezone: string;
  /** apprise-api base URL (e.g. http://apprise:8000); unset = no Apprise services. */
  appriseUrl?: string;
  /** GitHub "owner/repo" the optional release check asks (RELEASE_REPO). */
  releaseRepo: string;
  /** Where the app writes its own backups (BACKUP_DIR). Never created by the app. */
  backupDir: string;
  /** Largest backup an upload may restore (RESTORE_MAX_BYTES). */
  restoreMaxBytes: number;
  /** This build's version, from the image's build args (dev without them). */
  build: BuildInfo;
  /** The MQTT broker (M2); unset = no nodes, the app works as before. */
  mqtt?: MqttConfig;
  /**
   * RHIZEL_DEV_CLOCK=1: the development clock (dev/clock.ts), moved by hand through /api/dev/clock for tests and
   * development. Off by default; never for a real instance.
   */
  devClock?: boolean;
  /**
   * RHIZEL_DEV_SIM_NODES=1: a development-only flag that lets a simulated node attach to any system, for
   * deterministic tests and development (docs/dev/simulated-nodes.md). Off by default; never for a real instance.
   */
  devSimNodes?: boolean;
};

export type MqttConfig = {
  /** How the server reaches the broker (MQTT_URL), e.g. mqtt://mosquitto:1883. */
  url: string;
  /** The broker's admin login `rhizel-server` (MQTT_ADMIN_PASSWORD). */
  adminPassword: string;
  /** How nodes reach the broker (NODE_MQTT_HOST / NODE_MQTT_PORT), sent when pairing; null = ask in the app. */
  nodeHost: string | null;
  nodePort: number;
};

/** <repo>/data/species, from both src/ and dist/. */
const DEFAULT_SPECIES_DIR = fileURLToPath(new URL("../../data/species", import.meta.url));
/** <repo>/docs, from both src/ and dist/. */
const DEFAULT_DOCS_DIR = fileURLToPath(new URL("../../docs", import.meta.url));

/** The timezone until the grower sets one in Settings. */
export const defaultTimezone = (env: NodeJS.ProcessEnv = process.env) => env.TZ || "UTC";

/** Reads the environment; throws one error listing every missing or invalid variable. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = [];
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) problems.push(`${name} is required`);
    return value ?? "";
  };

  const databaseUrl = required("DATABASE_URL");
  const sessionSecret = required("SESSION_SECRET");
  if (sessionSecret && sessionSecret.length < 32) problems.push("SESSION_SECRET must be at least 32 characters");
  const passwordHash = required("APP_PASSWORD_HASH");
  const publicBaseUrl = required("PUBLIC_BASE_URL");
  if (publicBaseUrl && !URL.canParse(publicBaseUrl)) problems.push("PUBLIC_BASE_URL must be an absolute URL");

  let port = 8080;
  if (env.PORT) {
    port = Number(env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT must be an integer 1–65535");
  }

  let trustProxy = false;
  if (env.TRUST_PROXY !== undefined && env.TRUST_PROXY !== "") {
    if (env.TRUST_PROXY !== "true" && env.TRUST_PROXY !== "false") problems.push("TRUST_PROXY must be true or false");
    trustProxy = env.TRUST_PROXY === "true";
  }

  const appriseUrl = env.APPRISE_URL?.trim() || undefined;
  if (appriseUrl && !/^https?:\/\//.test(appriseUrl))
    problems.push("APPRISE_URL must be an http(s) URL, like http://apprise:8000");

  let restoreMaxBytes = 10 * 1024 ** 3;
  if (env.RESTORE_MAX_BYTES) {
    restoreMaxBytes = Number(env.RESTORE_MAX_BYTES);
    if (!Number.isSafeInteger(restoreMaxBytes) || restoreMaxBytes < 1)
      problems.push("RESTORE_MAX_BYTES must be a positive integer (bytes)");
  }

  let mqtt: MqttConfig | undefined;
  const mqttUrl = env.MQTT_URL?.trim();
  if (mqttUrl) {
    if (!/^mqtts?:\/\/[^/]+/.test(mqttUrl)) problems.push("MQTT_URL must look like mqtt://mosquitto:1883");
    const adminPassword = env.MQTT_ADMIN_PASSWORD?.trim();
    if (!adminPassword) problems.push("MQTT_ADMIN_PASSWORD is required with MQTT_URL");
    const nodeHost = env.NODE_MQTT_HOST?.trim() || null;
    if (nodeHost && !/^[A-Za-z0-9.-]+$/.test(nodeHost))
      problems.push("NODE_MQTT_HOST must be a host name or IPv4 address, without a port");
    const nodePort = env.NODE_MQTT_PORT ? Number(env.NODE_MQTT_PORT) : 1883;
    if (!Number.isInteger(nodePort) || nodePort < 1 || nodePort > 65535)
      problems.push("NODE_MQTT_PORT must be an integer 1–65535");
    mqtt = { url: mqttUrl, adminPassword: adminPassword ?? "", nodeHost, nodePort };
  }

  const devClockEnv = env.RHIZEL_DEV_CLOCK?.trim() ?? "";
  if (!["", "0", "1", "false", "true"].includes(devClockEnv)) problems.push("RHIZEL_DEV_CLOCK must be 1 or 0");
  const devClock = devClockEnv === "1" || devClockEnv === "true";
  const devSimNodesEnv = env.RHIZEL_DEV_SIM_NODES?.trim() ?? "";
  if (!["", "0", "1", "false", "true"].includes(devSimNodesEnv)) problems.push("RHIZEL_DEV_SIM_NODES must be 1 or 0");
  const devSimNodes = devSimNodesEnv === "1" || devSimNodesEnv === "true";

  if (problems.length > 0) throw new Error(`Invalid configuration:\n- ${problems.join("\n- ")}`);

  return {
    databaseUrl,
    port,
    publicBaseUrl,
    trustProxy,
    sessionSecret,
    passwordHash,
    photoDir: env.PHOTO_DIR || "/data/photos",
    speciesDir: env.SPECIES_DIR || DEFAULT_SPECIES_DIR,
    docsDir: env.DOCS_DIR || DEFAULT_DOCS_DIR,
    webDist: env.WEB_DIST || undefined,
    timezone: defaultTimezone(env),
    appriseUrl,
    backupDir: env.BACKUP_DIR?.trim() || "/data/backups",
    restoreMaxBytes,
    releaseRepo: env.RELEASE_REPO?.trim() || "Tymec/rhizel",
    build: parseDescribe(env.RHIZEL_DESCRIBE, env.RHIZEL_COMMIT),
    mqtt,
    devClock,
    devSimNodes,
  };
}
