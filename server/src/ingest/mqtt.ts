import mqtt, { type IClientOptions, type MqttClient } from "mqtt";

export type ConnectOptions = {
  clientId: string;
  username: string;
  password: string;
  /** Keep reconnecting after a drop (the server's own client). Off: a failed first connect rejects. */
  reconnect?: boolean;
  /** Keep subscriptions and queued QoS 1 messages across reconnects. */
  persistent?: boolean;
  will?: IClientOptions["will"];
  /**
   * Errors after the connect (a broker restart: ECONNRESET, a keepalive timeout). mqtt.js emits them as 'error'
   * events, and an EventEmitter 'error' nobody listens to ends the process, so one listener always stays.
   */
  onError?: (err: Error) => void;
};

/** Connects and resolves once the broker accepts; rejects on refusal (wrong login) or an unreachable broker. */
export function connectMqtt(url: string, o: ConnectOptions): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(url, {
      clientId: o.clientId,
      username: o.username,
      password: o.password,
      protocolVersion: 5,
      clean: !o.persistent,
      ...(o.persistent && { properties: { sessionExpiryInterval: 7 * 24 * 3600 } }),
      reconnectPeriod: o.reconnect ? 2000 : 0,
      connectTimeout: 10_000,
      will: o.will,
    });
    const fail = (err: Error) => {
      client.removeListener("connect", ok);
      client.end(true);
      reject(err);
    };
    const ok = () => {
      client.removeListener("error", fail);
      client.removeListener("close", closed);
      client.on("error", (err) => o.onError?.(err));
      resolve(client);
    };
    const closed = () => fail(new Error("The broker closed the connection"));
    client.once("connect", ok);
    client.once("error", fail);
    client.once("close", closed);
  });
}
