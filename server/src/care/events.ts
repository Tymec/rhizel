import type { UpkeepScope } from "@rhizel/shared";

export type CareLogged = { scope: { type: UpkeepScope; id: string }; kind: string; data: Record<string, unknown> };

/** Who wants to know when care is logged (the simulator nudges its values; M2). Called inside the transaction. */
export const careListeners = new Set<(e: CareLogged) => void>();

export function emitCareLogged(e: CareLogged): void {
  for (const l of careListeners) l(e);
}
