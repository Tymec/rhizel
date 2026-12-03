import type { SafetyPayload } from "@rhizel/protocol";
import type { LiveEvent } from "@rhizel/shared";
import type { SampleRow } from "../ingest/writer.js";

/**
 * What happens inside the server that others react to (M5a design §5): a node value stored, a node's connection,
 * a node's safety state, the broker going up or down, and `live` events that go to open apps as they are.
 */
export type BusEvent =
  | { type: "sample"; row: SampleRow }
  | { type: "node"; nodeId: string; conn: string; at: Date }
  | { type: "safety"; nodeId: string; rackId: string | null; safety: SafetyPayload; at: Date }
  | { type: "broker"; up: boolean; at: Date }
  | { type: "live"; event: LiveEvent };

type Listener = (e: BusEvent) => void;

/** In-process and synchronous; a listener that throws is reported and never reaches whoever emitted. */
export class EventBus {
  private listeners = new Set<Listener>();
  constructor(private readonly onError: (err: unknown) => void = () => {}) {}

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  emit(e: BusEvent): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(e);
      } catch (err) {
        this.onError(err);
      }
    }
  }

  size(): number {
    return this.listeners.size;
  }
}
