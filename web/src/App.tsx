import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { ApiRequestError } from "./api/client";
import { ToastProvider } from "./components/Toast";
import { CACHE_MAX_AGE, persister } from "./offline/persist";
import { startSender } from "./offline/sender";
import { router } from "./routes";

function onApiError(err: unknown) {
  if (err instanceof ApiRequestError && err.status === 401 && router.state.location.pathname !== "/login") {
    void router.navigate("/login", { replace: true });
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
  defaultOptions: {
    queries: {
      // Retry server errors, never client errors. A network error isn't retried here: it marks the app offline and
      // the health probe brings it back (offline/online.ts), and a retry would only sit paused meanwhile.
      retry: (count, err) => err instanceof ApiRequestError && err.status >= 500 && count < 2,
    },
    // Always run: offline, a queued write goes to the outbox and any other fails with "Needs a connection",
    // instead of TanStack pausing it out of sight.
    mutations: { retry: false, networkMode: "always" },
  },
});

/** A new build (its bundle's hashed name) throws the old cache away, so no page sees an old data shape. */
const buster = new URL(import.meta.url).pathname;

export function App() {
  // Changes made offline go out once there's a connection (design: offline queue).
  useEffect(() => startSender(queryClient), []);
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: CACHE_MAX_AGE, buster }}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </PersistQueryClientProvider>
  );
}
