/**
 * A return path from a query param, only when it stays in the app: starts with one "/", no "//" (another host) and
 * no backslash (browsers read "/\" as "//"). Anything else is null, so the caller goes where it would anyway.
 */
export function safeBack(raw: string | null): string | null {
  if (!raw || !/^\/(?!\/)/.test(raw) || raw.includes("\\")) return null;
  return raw;
}

/** `back` with `key=value` set, keeping its own query string. */
export function withParam(back: string, key: string, value: string): string {
  const url = new URL(back, "http://app.invalid");
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}${url.hash}`;
}
