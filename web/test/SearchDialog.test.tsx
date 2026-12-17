import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Sheet } from "../src/components/Sheet";
import { Shell } from "../src/routes";
import { strings } from "../src/strings";
import { plant, ROOM, species, system, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi, trackClient } from "./render";

function renderShell(home = <p>home</p>, plants: unknown[] = [plant()]) {
  mockApi({
    "GET /api/auth/me": { authenticated: true },
    "GET /api/plants": plants,
    "GET /api/locations": [ROOM],
    "GET /api/systems": [system()],
    "GET /api/vessels": [vessel()],
    "GET /api/species": species,
  });
  const client = trackClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const router = createMemoryRouter(
    [
      {
        element: <Shell />,
        children: [
          { path: "/", element: home },
          { path: "/plants/:id", element: <p>plant page</p> },
        ],
      },
    ],
    { initialEntries: ["/"] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("search dialog", () => {
  it("shows the other name a result was found by, in a muted line", async () => {
    setWide(true);
    const user = userEvent.setup();
    renderShell(<p>home</p>, [plant({ name: "Chili 1", aliases: ["Rosie"] })]);
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: strings.search.label }), "rosie");
    expect(await screen.findByText(strings.search.alsoCalled("Rosie"))).toBeInTheDocument();
    await user.clear(screen.getByRole("combobox", { name: strings.search.label }));
    await user.type(screen.getByRole("combobox", { name: strings.search.label }), "chili");
    expect(await screen.findByText("Chili 1")).toBeInTheDocument();
    expect(screen.queryByText(strings.search.alsoCalled("Rosie"))).toBeNull();
  });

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

  it("lists the Gallery among the quick pages before anything is typed", async () => {
    setWide(true);
    const user = userEvent.setup();
    renderShell();
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("option", { name: /Gallery/ })).toBeInTheDocument();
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

describe("search after a resize", () => {
  it("search does not reopen after the window narrows and widens", async () => {
    setWide(true);
    const user = userEvent.setup();
    renderShell();
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    act(() => setWide(false));
    act(() => setWide(true));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("arrow down with no results keeps the first option active", async () => {
    setWide(true);
    const user = userEvent.setup();
    renderShell();
    await screen.findByText("home");
    await user.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox", { name: strings.search.label });
    await user.type(box, "zzz");
    await user.keyboard("{ArrowDown}");
    await user.clear(box);
    await user.type(box, "hab");
    expect(await screen.findByRole("option", { name: /Habanero 1/ })).toHaveAttribute("aria-selected", "true");
  });
});
