const BASE = "http://app.invalid";

/**
 * A return path from a query param, only when it stays in the app: starts with one "/", no "//" (another host), no
 * backslash (browsers read "/\" as "//") and no control characters (browsers drop tabs and newlines). The path is
 * normalised the way the browser will read it ("/.//x" is "//x") and refused if that leaves the app. Anything else is
 * null, so the caller goes where it would anyway.
 */
export function safeBack(raw: string | null): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
  if (!raw || !/^\/(?!\/)/.test(raw) || /[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE || url.pathname.startsWith("//")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** `back` with `key=value` set, keeping its own query string and hash; null if the result isn't a safe path. */
export function withParam(back: string, key: string, value: string): string | null {
  const safe = safeBack(back);
  if (!safe) return null;
  const url = new URL(safe, BASE);
  url.searchParams.set(key, value);
  return safeBack(`${url.pathname}${url.search}${url.hash}`);
}
