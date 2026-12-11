import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { useVessels } from "../src/api/queries";
import { ROOM, vessel } from "./fixtures";
import { mockApi, trackClient } from "./render";

const OTHER = "55555555-5555-4555-8555-555555555555";

function setup() {
  const mine = vessel({ name: "Mine" });
  const theirs = vessel({ id: "66666666-6666-4666-8666-666666666666", name: "Theirs", location_id: OTHER });
  mockApi({
    "GET /api/vessels": (_b: unknown, url: URL) =>
      new Promise((r) => setTimeout(() => r(url.searchParams.get("location_id") === OTHER ? [theirs] : [mine]), 30)),
  });
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return wrapper;
}

describe("useVessels", () => {
  it("never shows another room's vessels while a new room loads", async () => {
    const { result, rerender } = renderHook(({ room }) => useVessels({ location_id: room }), {
      wrapper: setup(),
      initialProps: { room: ROOM.id },
    });
    await waitFor(() => expect(result.current.data?.map((v) => v.name)).toEqual(["Mine"]));
    rerender({ room: OTHER });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data?.map((v) => v.name)).toEqual(["Theirs"]));
  });

  it("keeps the list on screen when only the archived switch changes", async () => {
    const { result, rerender } = renderHook(
      ({ all }) => useVessels({ location_id: ROOM.id, ...(all && { include_archived: "true" }) }),
      {
        wrapper: setup(),
        initialProps: { all: false },
      },
    );
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    rerender({ all: true });
    expect(result.current.data).toHaveLength(1);
    expect(result.current.isPlaceholderData).toBe(true);
  });
});
