import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sheet } from "../src/components/Sheet";
import { Shell } from "../src/routes";
import { strings } from "../src/strings";
import { plant, ROOM, species, system, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi } from "./render";

afterEach(() => vi.unstubAllGlobals());

function renderShell(home = <p>home</p>) {
  mockApi({ "GET /api/auth/me": { authenticated: true }, "GET /api/plants": [plant()], "GET /api/locations": [ROOM], "GET /api/systems": [system()], "GET /api/vessels": [vessel()], "GET /api/species": species });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ element: <Shell />, children: [{ path: "/", element: home }, { path: "/plants/:id", element: <p>plant page</p> }] }], { initialEntries: ["/"] });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("search dialog", () => {
  it("ctrl+k opens search and enter opens the plant", async () => {
    setWide(true);
    const user = userEvent.setup();
    const router = renderShell();
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox", { name: strings.search.label });
    await user.type(box, "hab");
    expect(await screen.findByRole("option", { name: /Habanero 1/ })).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await act(async () => {});
    expect(router.state.location.pathname).toBe(`/plants/${plant().id}`);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no shortcut on the phone", async () => {
    setWide(false);
    const user = userEvent.setup();
    renderShell();
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("search over a dialog", () => {
  it("ctrl+k does nothing while another dialog is open", async () => {
    setWide(true);
    const user = userEvent.setup();
    renderShell(
      <Sheet open title="Note" onClose={() => {}}>
        <p>home</p>
      </Sheet>,
    );
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
