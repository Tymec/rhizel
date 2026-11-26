/**
 * Improv Wi-Fi (improv-wifi.com), the way Rhizel nodes are paired (M2 design §6, contract change 6): the app sends
 * the broker login with a Rhizel command (0xE0), then the Wi-Fi with the standard one. One client over two
 * transports: Bluetooth (Chrome on Android and desktop) and serial over USB.
 */

export const CMD = { wifi: 0x01, deviceInfo: 0x03, broker: 0xe0 } as const;
export const STATE = { authRequired: 0x01, authorized: 0x02, provisioning: 0x03, provisioned: 0x04 } as const;

export type ImprovEvent =
  | { type: "state"; state: number }
  | { type: "error"; error: number }
  | { type: "result"; command: number; strings: string[] };

export interface ImprovTransport {
  /** Sends one RPC command; the transport frames it (BLE: checksum; serial: IMPROV header). */
  sendRpc(cmd: number, strings: string[]): Promise<void>;
  onEvent(cb: (e: ImprovEvent) => void): () => void;
  /** The node's current state (BLE: read the characteristic; serial: ask for it). */
  readState(): Promise<number>;
  close(): Promise<void>;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const checksum = (b: Iterable<number>) => {
  let s = 0;
  for (const x of b) s += x;
  return s & 0xff;
};

/** [command, length, (len, bytes)…, checksum]; the serial transport leaves the checksum to its frame. */
export function encodeRpc(cmd: number, strings: string[], opts: { checksum?: boolean } = {}): Uint8Array {
  const data = strings.flatMap((s) => {
    const b = [...enc.encode(s)];
    if (b.length > 255) throw new Error("Too long for the node");
    return [b.length, ...b];
  });
  const body = [cmd, data.length, ...data];
  return new Uint8Array(opts.checksum === false ? body : [...body, checksum(body)]);
}

/** An RPC result: [command, length, (len, bytes)…, checksum?]. */
export function decodeResult(b: Uint8Array): { command: number; strings: string[] } {
  const strings: string[] = [];
  const end = 2 + (b[1] ?? 0);
  for (let i = 2; i < end && i < b.length; ) {
    const len = b[i]!;
    strings.push(dec.decode(b.slice(i + 1, i + 1 + len)));
    i += 1 + len;
  }
  return { command: b[0] ?? 0, strings };
}

const HEADER = [...enc.encode("IMPROV")];
const SERIAL_TYPE = { state: 0x01, error: 0x02, rpc: 0x03, result: 0x04 } as const;

/** A serial frame: "IMPROV", version 1, type, length, data, checksum (sum of every byte before it). */
export function encodeSerial(type: number, data: Uint8Array): Uint8Array {
  const body = [...HEADER, 1, type, data.length, ...data];
  return new Uint8Array([...body, checksum(body)]);
}

/** Finds Improv frames in a serial stream that also carries the node's log lines. */
export class SerialParser {
  private buf: number[] = [];
  constructor(private readonly emit: (e: ImprovEvent) => void) {}

  push(chunk: Uint8Array): void {
    this.buf.push(...chunk);
    for (;;) {
      const start = this.findHeader();
      if (start < 0) {
        this.buf = this.buf.slice(-(HEADER.length - 1));
        return;
      }
      this.buf = this.buf.slice(start);
      if (this.buf.length < 10) return;
      const len = this.buf[8]!;
      if (this.buf.length < 10 + len) return;
      const frame = this.buf.slice(0, 10 + len);
      this.buf = this.buf.slice(10 + len);
      if (frame[9 + len] !== checksum(frame.slice(0, 9 + len))) continue;
      const type = frame[7]!;
      const data = new Uint8Array(frame.slice(9, 9 + len));
      if (type === SERIAL_TYPE.state) this.emit({ type: "state", state: data[0]! });
      else if (type === SERIAL_TYPE.error) this.emit({ type: "error", error: data[0]! });
      else if (type === SERIAL_TYPE.result) this.emit({ type: "result", ...decodeResult(data) });
    }
  }

  private findHeader(): number {
    outer: for (let i = 0; i + HEADER.length <= this.buf.length; i++) {
      for (let j = 0; j < HEADER.length; j++) if (this.buf[i + j] !== HEADER[j]) continue outer;
      return i;
    }
    return -1;
  }
}

/** Plain words for the node's error codes. */
export function improvError(code: number): string {
  switch (code) {
    case 0x01:
    case 0x02:
      return "The node didn't understand the app. Update its firmware.";
    case 0x03:
      return "The node couldn't join the Wi-Fi. Check the password, and that it's a 2.4 GHz network.";
    case 0x04:
      return "Press the button on the node first.";
    default:
      return "Something went wrong on the node. Try again.";
  }
}

export type DeviceInfo = { firmware: string; version: string; chip: string; name: string };

export class ImprovClient {
  private listeners = new Set<(e: ImprovEvent) => void>();
  private readonly off: () => void;

  constructor(
    private readonly t: ImprovTransport,
    private readonly opts: { timeoutMs?: number } = {},
  ) {
    this.off = t.onEvent((e) => {
      for (const l of this.listeners) l(e);
    });
  }

  /** Resolves on `done(event)`, rejects on an error state or after the timeout. */
  private wait<T>(done: (e: ImprovEvent) => T | undefined, ms: number, start: () => Promise<void>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        this.listeners.delete(on);
      };
      const on = (e: ImprovEvent) => {
        if (e.type === "error" && e.error !== 0) {
          stop();
          reject(new Error(improvError(e.error)));
          return;
        }
        const v = done(e);
        if (v !== undefined) {
          stop();
          resolve(v);
        }
      };
      const timer = setTimeout(() => {
        stop();
        reject(new Error("The node didn't answer. Is it still in setup mode?"));
      }, ms);
      this.listeners.add(on);
      start().catch((err: unknown) => {
        stop();
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  private rpc(cmd: number, strings: string[], ms = this.opts.timeoutMs ?? 15_000): Promise<string[]> {
    return this.wait(
      (e) => (e.type === "result" && e.command === cmd ? e.strings : undefined),
      ms,
      () => this.t.sendRpc(cmd, strings),
    );
  }

  async deviceInfo(): Promise<DeviceInfo> {
    const [firmware = "", version = "", chip = "", name = ""] = await this.rpc(CMD.deviceInfo, []);
    return { firmware, version, chip, name };
  }

  /** A node may want its button pressed before it takes settings (Improv "authorization required"). */
  async authorize(ask: () => void): Promise<void> {
    if ((await this.t.readState()) !== STATE.authRequired) return;
    ask();
    await this.wait(
      (e) => (e.type === "state" && e.state >= STATE.authorized ? true : undefined),
      this.opts.timeoutMs ?? 120_000,
      async () => {},
    );
  }

  /** Rhizel's own command: where the broker is, the node's login and the timezone. */
  async sendBroker(b: { host: string; port: number; user: string; password: string; tz: string }): Promise<void> {
    await this.rpc(CMD.broker, [b.host, String(b.port), b.user, b.password, b.tz]);
  }

  /** The standard Wi-Fi command; resolves once the node says it's provisioned. */
  async sendWifi(ssid: string, password: string): Promise<void> {
    await this.wait(
      (e) =>
        (e.type === "result" && e.command === CMD.wifi) || (e.type === "state" && e.state === STATE.provisioned)
          ? true
          : undefined,
      this.opts.timeoutMs ?? 30_000,
      () => this.t.sendRpc(CMD.wifi, [ssid, password]),
    );
  }

  async close(): Promise<void> {
    this.off();
    await this.t.close();
  }
}
