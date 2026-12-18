import type { PotType } from "@rhizel/shared";

/** The developer API of a running Rhizel, as the fault script uses it (an assistant key with the `dev` scope). */
export type SimView = {
  id: string;
  kind: "unit" | "pot";
  pot_type?: PotType;
  running: boolean;
  entities: string[];
  overrides: Record<string, { value?: number | boolean; quality?: string; drop?: true; until: number }>;
  drift: Record<string, number>;
  offline_until: string | null;
};

export type SimApi = {
  list(): Promise<SimView[]>;
  add(kind: "unit" | "pot", potType?: PotType): Promise<SimView>;
  remove(node: string): Promise<void>;
  call(node: string, action: string, body: object): Promise<SimView>;
};

export function makeApi(baseUrl: string, key: string, fetchImpl: typeof fetch = fetch): SimApi {
  const base = baseUrl.replace(/\/+$/, "");
  const request = async (method: string, path: string, body?: object) => {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (res.status === 204) return null;
    const text = await res.text();
    const json = text ? (JSON.parse(text) as { error?: { message?: string } }) : null;
    if (!res.ok) {
      if (res.status === 404 && path === "/api/dev/sims")
        throw new Error("Developer mode is off: turn it on in Settings › General");
      throw new Error(json?.error?.message ?? `${method} ${path} → ${res.status}`);
    }
    return json;
  };
  return {
    list: async () => (await request("GET", "/api/dev/sims")) as SimView[],
    add: async (kind, potType) =>
      (await request("POST", "/api/dev/sims", { kind, ...(potType && { pot_type: potType }) })) as SimView,
    remove: async (node) => void (await request("DELETE", `/api/dev/sims/${node}`)),
    call: async (node, action, body) => (await request("POST", `/api/dev/sims/${node}/${action}`, body)) as SimView,
  };
}
