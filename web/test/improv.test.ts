import { describe, expect, it, vi } from "vitest";
import {
  CMD,
  decodeResult,
  encodeRpc,
  encodeSerial,
  ImprovClient,
  type ImprovEvent,
  type ImprovTransport,
  SerialParser,
} from "../src/nodes/improv";

const bytes = (s: string) => [...new TextEncoder().encode(s)];
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0) & 0xff;

describe("Improv packets", () => {
  it("an RPC command is [command, length, data…, checksum of all before]", () => {
    const p = [...encodeRpc(CMD.wifi, ["Net", "pw"])];
    const data = [3, ...bytes("Net"), 2, ...bytes("pw")];
    expect(p).toEqual([0x01, data.length, ...data, sum([0x01, data.length, ...data])]);
  });

  it("a result decodes to its command and strings", () => {
    const strings = ["Rhizel", "0.1.0", "esp32-s3", "rz-unit-a1b2c3"];
    const data = strings.flatMap((s) => [s.length, ...bytes(s)]);
    const raw = [0x03, data.length, ...data];
    expect(decodeResult(new Uint8Array([...raw, sum(raw)]))).toEqual({ command: 0x03, strings });
  });

  it("serial frames are IMPROV, version 1, type, length, data, checksum; the parser reads them back", () => {
    const frame = encodeSerial(0x03, encodeRpc(CMD.deviceInfo, [], { checksum: false }));
    expect([...frame.slice(0, 9)]).toEqual([...bytes("IMPROV"), 1, 0x03, 2]);
    expect(frame.at(-1)).toBe(sum([...frame.slice(0, -1)]));
    const events: ImprovEvent[] = [];
    const parser = new SerialParser((e) => events.push(e));
    const state = encodeSerial(0x01, new Uint8Array([0x02]));
    // Noise from the node's log in between, and a frame split across reads.
    parser.push(new Uint8Array([...bytes("boot ok\r\n"), ...state.slice(0, 5)]));
    parser.push(state.slice(5));
    expect(events).toEqual([{ type: "state", state: 2 }]);
  });
});

/** A node on the other end: answers device info, broker and Wi-Fi like the firmware should. */
function fakeNode(opts: { state?: number; wifiError?: number; silent?: boolean } = {}) {
  let listener: (e: ImprovEvent) => void = () => {};
  const sent: { cmd: number; strings: string[] }[] = [];
  let state = opts.state ?? 2;
  const t: ImprovTransport & { press(): void; sent: typeof sent } = {
    sent,
    async readState() {
      return state;
    },
    onEvent(cb) {
      listener = cb;
      return () => {};
    },
    async sendRpc(cmd, strings) {
      sent.push({ cmd, strings });
      if (opts.silent) return;
      queueMicrotask(() => {
        if (state === 1 && cmd !== CMD.deviceInfo) return listener({ type: "error", error: 0x04 });
        if (cmd === CMD.deviceInfo)
          return listener({ type: "result", command: cmd, strings: ["Rhizel", "0.1.0", "esp32-s3", "rz-unit-a1b2c3"] });
        if (cmd === CMD.broker) return listener({ type: "result", command: cmd, strings: [] });
        if (cmd === CMD.wifi) {
          if (opts.wifiError) return listener({ type: "error", error: opts.wifiError });
          listener({ type: "state", state: 3 });
          listener({ type: "state", state: 4 });
          listener({ type: "result", command: cmd, strings: [] });
        }
      });
    },
    async close() {},
    press() {
      state = 2;
      listener({ type: "state", state: 2 });
    },
  };
  return t;
}

describe("ImprovClient", () => {
  it("reads the node id from device info", async () => {
    const c = new ImprovClient(fakeNode());
    expect(await c.deviceInfo()).toEqual({
      firmware: "Rhizel",
      version: "0.1.0",
      chip: "esp32-s3",
      name: "rz-unit-a1b2c3",
    });
  });

  it("sends the broker login (0xE0) and then the Wi-Fi", async () => {
    const node = fakeNode();
    const c = new ImprovClient(node);
    await c.sendBroker({ host: "192.168.20.5", port: 1883, user: "rz-unit-a1b2c3", password: "K7QM-4XHT", tz: "UTC0" });
    await c.sendWifi("Garden-IoT", "secret");
    expect(node.sent).toEqual([
      { cmd: 0xe0, strings: ["192.168.20.5", "1883", "rz-unit-a1b2c3", "K7QM-4XHT", "UTC0"] },
      { cmd: 0x01, strings: ["Garden-IoT", "secret"] },
    ]);
  });

  it("a node waiting for its button asks for it, then goes on", async () => {
    const node = fakeNode({ state: 1 });
    const c = new ImprovClient(node);
    const ask = vi.fn(() => setTimeout(() => node.press(), 10));
    await c.authorize(ask);
    expect(ask).toHaveBeenCalledOnce();
    await c.sendWifi("Garden-IoT", "secret");
  });

  it("a Wi-Fi it can't join is a plain message", async () => {
    const c = new ImprovClient(fakeNode({ wifiError: 0x03 }));
    await expect(c.sendWifi("Garden-IoT", "wrong")).rejects.toThrow(/couldn't join .*Wi-Fi/);
  });

  it("a node that doesn't answer times out", async () => {
    const c = new ImprovClient(fakeNode({ silent: true }), { timeoutMs: 50 });
    await expect(c.deviceInfo()).rejects.toThrow(/didn't answer/);
  });
});
