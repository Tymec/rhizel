# Protocol fixtures

Messages a node (or the server) may send, one per file: `{ "topic": "...", "payload": ... }`. A string payload is sent
as-is (plain `online`, or text that isn't JSON); anything else is sent as JSON.

- `valid/` must parse. Firmware messages that the server must understand belong here.
- `invalid/` must fail; `"error"` is a piece of the error text it must produce (`"topic"` for a topic the protocol
  doesn't define).

Check a capture from a real node: `mosquitto_sub -v -t 'rhizel/#' > capture.txt`, then
`pnpm -F @rhizel/protocol validate capture.txt`.
