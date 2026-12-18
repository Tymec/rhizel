import { randomInt } from "node:crypto";

/** No 0/O, 1/I/L: easy to read off a phone and type into a node's setup page (design: contract change 4). */
const NODE_PASSWORD_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const NODE_PASSWORD_RE = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;

/** `XXXX-XXXX`, about 40 bits; the broker hashes it slowly and only the nodes' network reaches it. */
export function makeNodePassword(): string {
  const pick = () => NODE_PASSWORD_ALPHABET[randomInt(NODE_PASSWORD_ALPHABET.length)];
  const four = () => Array.from({ length: 4 }, pick).join("");
  return `${four()}-${four()}`;
}

/** A broker login for external devices: typed once into a device's settings, so it can be long (about 119 bits). */
export function makeLoginPassword(): string {
  return Array.from({ length: 24 }, () => NODE_PASSWORD_ALPHABET[randomInt(NODE_PASSWORD_ALPHABET.length)]).join("");
}
