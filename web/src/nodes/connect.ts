import { decodeResult, encodeRpc, encodeSerial, type ImprovEvent, type ImprovTransport, SerialParser } from "./improv";

// Web Bluetooth and Web Serial aren't in TypeScript's DOM types yet: the parts used here.
type Characteristic = {
  value?: DataView;
  readValue(): Promise<DataView>;
  writeValueWithResponse(v: Uint8Array): Promise<void>;
  startNotifications(): Promise<Characteristic>;
  addEventListener(type: "characteristicvaluechanged", cb: (e: Event) => void): void;
};
type Bluetooth = {
  requestDevice(o: { filters: { services: string[] }[]; optionalServices?: string[] }): Promise<{
    name?: string;
    gatt?: {
      connect(): Promise<{
        getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<Characteristic> }>;
      }>;
      disconnect(): void;
    };
  }>;
};
type SerialPort = {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
};
type Serial = { requestPort(): Promise<SerialPort> };

const nav = () => navigator as unknown as { bluetooth?: Bluetooth; serial?: Serial };
export const hasBluetooth = () => typeof navigator !== "undefined" && Boolean(nav().bluetooth);
export const hasSerial = () => typeof navigator !== "undefined" && Boolean(nav().serial);

const uuid = (n: number) => `00467768-6228-2272-4663-27747826800${n}`;
const SERVICE = uuid(0);

/** Chrome's own picker lists nodes in setup mode (advertising the Improv service). */
export async function openBluetooth(): Promise<ImprovTransport> {
  const device = await nav().bluetooth!.requestDevice({ filters: [{ services: [SERVICE] }] });
  const server = await device.gatt!.connect();
  const service = await server.getPrimaryService(SERVICE);
  const [state, error, rpc, result] = await Promise.all([1, 2, 3, 4].map((n) => service.getCharacteristic(uuid(n))));
  const listeners = new Set<(e: ImprovEvent) => void>();
  const emit = (e: ImprovEvent) => {
    for (const l of listeners) l(e);
  };
  const bytes = (e: Event) => {
    const v = (e.target as unknown as Characteristic).value!;
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  };
  state!.addEventListener("characteristicvaluechanged", (e) => emit({ type: "state", state: bytes(e)[0]! }));
  error!.addEventListener("characteristicvaluechanged", (e) => emit({ type: "error", error: bytes(e)[0]! }));
  result!.addEventListener("characteristicvaluechanged", (e) => {
    const b = bytes(e);
    if (b.length < 2) return;
    emit({ type: "result", ...decodeResult(b) });
  });
  await Promise.all([state!.startNotifications(), error!.startNotifications(), result!.startNotifications()]);
  return {
    sendRpc: (cmd, strings) => rpc!.writeValueWithResponse(encodeRpc(cmd, strings)),
    onEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readState: async () => (await state!.readValue()).getUint8(0),
    close: async () => device.gatt!.disconnect(),
  };
}

/** A node plugged into this computer by USB (Improv over serial, 115200 baud). */
export async function openSerial(): Promise<ImprovTransport> {
  const port = await nav().serial!.requestPort();
  await port.open({ baudRate: 115_200 });
  const listeners = new Set<(e: ImprovEvent) => void>();
  let lastState = 0;
  const parser = new SerialParser((e) => {
    if (e.type === "state") lastState = e.state;
    for (const l of listeners) l(e);
  });
  const reader = port.readable!.getReader();
  let open = true;
  void (async () => {
    while (open) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) break;
      if (value) parser.push(value);
    }
  })();
  const writer = port.writable!.getWriter();
  const send = (type: number, data: Uint8Array) => writer.write(encodeSerial(type, data));
  return {
    sendRpc: (cmd, strings) => send(0x03, encodeRpc(cmd, strings, { checksum: false })),
    onEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readState: async () => {
      // Serial command 0x02 asks the node to send its state.
      await send(0x03, encodeRpc(0x02, [], { checksum: false }));
      await new Promise((r) => setTimeout(r, 300));
      return lastState;
    },
    close: async () => {
      open = false;
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      writer.releaseLock();
      await port.close().catch(() => {});
    },
  };
}
