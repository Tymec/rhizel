import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { ApiRequestError } from "./api/client";
import { ToastProvider } from "./components/Toast";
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
      // Retry network blips, never client errors.
      retry: (count, err) => err instanceof ApiRequestError && (err.status === 0 || err.status >= 500) && count < 2,
    },
    mutations: { retry: false },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  );
}
