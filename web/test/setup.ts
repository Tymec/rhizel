import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetClockOffset } from "../src/api/client";
import { reportReachable } from "../src/offline/online";
import { resetSender } from "../src/offline/sender";
import { setMedia } from "./media";
import { clearRenderedClients } from "./render";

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

beforeEach(() => {
  if (unmockedFetches.length > 0) {
    const leaked = unmockedFetches.splice(0);
    throw new Error(`Unmocked fetch call(s) leaked from a previous test:\n  ${leaked.join("\n  ")}`);
  }
  setMedia({});
  reportReachable();
});

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await clearRenderedClients();
  await resetSender();
  reportReachable();
  resetClockOffset();
  if (unmockedFetches.length > 0) {
    const leaked = unmockedFetches.splice(0);
    throw new Error(`Unexpected unmocked fetch call(s) reached fallback fetch:\n  ${leaked.join("\n  ")}`);
  }
});
