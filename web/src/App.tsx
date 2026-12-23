import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { ApiRequestError } from "./api/client";
import { ToastProvider } from "./components/Toast";
import { CACHE_MAX_AGE, persister } from "./offline/persist";
import { startReapply } from "./offline/reapply";
import { startSender } from "./offline/sender";
import { router } from "./routes";

/** The pages that work without a login: a 401 there has nowhere better to go. */
const PUBLIC_PAGES = new Set(["/login", "/recover"]);

function onApiError(err: unknown) {
  if (err instanceof ApiRequestError && err.status === 401 && !PUBLIC_PAGES.has(router.state.location.pathname)) {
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

/**
 * Bump when a cached API answer changes shape incompatibly: the cache kept on the phone is then thrown away instead of
 * fed to a page that expects the new shape. Kept across ordinary deploys, so an update doesn't empty the app offline.
 */
const CACHE_VERSION = "2";
/** Not kept on the phone: big, or only useful live. */
const NOT_KEPT = new Set(["activity", "search", "backups", "gallery", "camera-live"]);

export function App() {
  // Changes made offline go out once there's a connection (design: offline queue).
  useEffect(() => {
    const stopSender = startSender(queryClient);
    const stopReapply = startReapply(queryClient);
    return () => {
      stopSender();
      stopReapply();
    };
  }, []);
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: CACHE_MAX_AGE,
        buster: CACHE_VERSION,
        dehydrateOptions: {
          shouldDehydrateQuery: (q) => q.state.status === "success" && !NOT_KEPT.has(String(q.queryKey[0])),
        },
      }}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </PersistQueryClientProvider>
  );
}
