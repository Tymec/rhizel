import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** Only what a home network uses: private IPv4, the range VPNs hand out, and unique local IPv6. */
const HOME = new BlockList();
HOME.addSubnet("10.0.0.0", 8);
HOME.addSubnet("172.16.0.0", 12);
HOME.addSubnet("192.168.0.0", 16);
HOME.addSubnet("100.64.0.0", 10);
HOME.addSubnet("fc00::", 7, "ipv6");

/** Cloud metadata services that sit inside those ranges. */
const NEVER = new BlockList();
NEVER.addAddress("100.100.100.200");
NEVER.addAddress("fd00:ec2::254", "ipv6");

/** The IPv4 address inside an IPv4-mapped IPv6 one (`::ffff:a.b.c.d`, however it is written), else null. */
function mappedV4(ip: string): string | null {
  // The URL parser writes any IPv6 address in one shortest form, with the last 32 bits in hex.
  const host = new URL(`http://[${ip}]/`).hostname;
  const m = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(host);
  if (!m) return null;
  const [hi, lo] = [Number.parseInt(m[1]!, 16), Number.parseInt(m[2]!, 16)];
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

/**
 * Whether a camera may be asked at this address. An allow list, so loopback, link-local (169.254.169.254 too),
 * unspecified, multicast and public addresses are all refused, also written as IPv4-mapped IPv6.
 */
export function isHomeAddress(ip: string): boolean {
  const family = isIP(ip);
  // A zone (`%eth0`) only goes with link-local addresses.
  if (!family || ip.includes("%")) return false;
  if (family === 4) return HOME.check(ip) && !NEVER.check(ip);
  const v4 = mappedV4(ip);
  if (v4) return isHomeAddress(v4);
  return HOME.check(ip, "ipv6") && !NEVER.check(ip, "ipv6");
}

export type Address = { address: string; family: number };
/** How cameras are reached. Only tests pass another one to buildApp; no setting or environment changes it. */
export type CameraNet = {
  allowed(ip: string): boolean;
  lookup(host: string): Promise<Address[]>;
};
export const homeNet: CameraNet = {
  allowed: isHomeAddress,
  lookup: (host) => lookup(host, { all: true, verbatim: true }),
};
