import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetClockOffset } from "../src/api/client";
import { reportReachable } from "../src/offline/online";
import { resetSender } from "../src/offline/sender";
import { setMedia } from "./media";
import { clearRenderedClients } from "./render";

// findBy*/waitFor poll up to this long, but return as soon as they match. The 1 s default is too tight for the
// heavy pages (Plant, Add plant) when the machine is loaded, e.g. the server suite running alongside.
configure({ asyncUtilTimeout: 5000 });

const unmockedFetches: string[] = [];

/** No test may reach the network: an unmocked fetch gets a 404 and fails the test (unstubbing restores this). */
const fencedFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? "GET").toUpperCase();
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  unmockedFetches.push(`${method} ${url}`);
  return new Response(JSON.stringify({ error: { code: "not_found", message: `no mock for ${method} ${url}` } }), {
    status: 404,
    headers: { "content-type": "application/json" },
  });
};
globalThis.fetch = fencedFetch;

// A call that lands between tests is reported here. One that lands during a later test is reported for that test.
beforeEach(() => {
  if (unmockedFetches.length > 0) {
    const leaked = unmockedFetches.splice(0);
    throw new Error(`Unmocked fetch call(s) leaked from a previous test:\n  ${leaked.join("\n  ")}`);
  }
  setMedia({});
  reportReachable();
});

// Every reset runs before anything throws: a throw here would skip the per-file afterEach hooks too.
afterEach(async () => {
  const leaked = unmockedFetches.splice(0);
  vi.useRealTimers();
  cleanup();
  await clearRenderedClients();
  const stuck = await resetSender().catch((e: unknown) => e);
  reportReachable();
  resetClockOffset();
  if (stuck) throw stuck;
  if (leaked.length > 0) {
    throw new Error(`Unexpected unmocked fetch call(s) reached fallback fetch:\n  ${leaked.join("\n  ")}`);
  }
});
