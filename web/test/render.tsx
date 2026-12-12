import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { vi } from "vitest";
import { UsageProvider } from "../src/components/gear/UsageHost";
import { ToastProvider } from "../src/components/Toast";

type Handler = (body: unknown, url: URL) => unknown;

class HttpError {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}
/** A handler result that answers with an error status, e.g. httpError(409, "Taken"). */
export const httpError = (status: number, message: string, code = "conflict") =>
  new HttpError(status, { error: { code, message } });

/** Stubs fetch with "METHOD /path" handlers (query string ignored for matching). Returns the call log. */
export function mockApi(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://localhost");
      const method = init.method ?? "GET";
      const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: url.pathname, body });
      const key = `${method} ${url.pathname}`;
      const handler = routes[key];
      if (!(key in routes)) {
        return new Response(
          JSON.stringify({ error: { code: "not_found", message: `no mock for ${method} ${url.pathname}` } }),
          {
            status: 404,
            headers: { "content-type": "application/json" },
          },
        );
      }
      const result = await (typeof handler === "function" ? (handler as Handler)(body, url) : handler);
      if (result === undefined) return new Response(null, { status: 204 });
      if (result instanceof HttpError)
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: { "content-type": "application/json" },
        });
      return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

const activeClients = new Set<QueryClient>();

/** Lets teardown cancel and clear a QueryClient a test mounts itself (renderAt tracks its own). */
export function trackClient(client: QueryClient): QueryClient {
  activeClients.add(client);
  return client;
}

/** Cancels in-flight queries and clears caches of every QueryClient rendered during a test. */
export async function clearRenderedClients(): Promise<void> {
  const clients = [...activeClients];
  activeClients.clear();
  await Promise.all(clients.map((c) => c.cancelQueries()));
  for (const c of clients) c.clear();
}

/** Renders `element` at `path` (pattern) for `url` inside a fresh QueryClient and memory router. */
export function renderAt(
  element: ReactNode,
  {
    path,
    url,
    client: given,
    state,
    more = [],
  }: {
    path: string;
    url: string;
    client?: QueryClient;
    state?: unknown;
    /** Other pages the test can navigate to. */
    more?: { path: string; element: ReactNode }[];
  },
) {
  const client =
    given ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  trackClient(client);
  // A layout like the app's Shell: what it hosts (What you used) outlives the page.
  const router = createMemoryRouter(
    [
      {
        element: (
          <UsageProvider>
            <Outlet />
          </UsageProvider>
        ),
        children: [{ path, element }, ...more, { path: "*", element: <p>elsewhere</p> }],
      },
    ],
    { initialEntries: [state === undefined ? url : { pathname: url, state }] },
  );
  const result = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...result, router };
}
