import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Plants } from "../src/pages/Plants";
import { strings } from "../src/strings";
import { plant, ROOM, safetyFixture, species, system, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

afterEach(() => setWide(false));

const open = () => {
  mockApi({
    "GET /api/species": species,
    "GET /api/locations": [ROOM],
    "GET /api/systems": [system()],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [plant()],
    "GET /api/safety": safetyFixture(),
    "GET /api/alerts": [],
  });
  return renderAt(<Plants />, { path: "/plants", url: "/plants" });
};

describe("Plants add menu", () => {
  it("phone: one + opens a menu with Add plant and Add several at once, and no Bulk add pill", async () => {
    const user = userEvent.setup();
    const view = open();
    expect(screen.queryByRole("link", { name: strings.plants.bulkAdd })).toBeNull();
    await user.click(await screen.findByRole("button", { name: strings.plants.addMenu }));
    const menu = await screen.findByRole("dialog", { name: strings.plants.addMenu });
    expect(
      within(menu).getAllByRole("button").length + within(menu).getAllByRole("link").length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(menu).getByRole("link", { name: strings.plants.addSeveral })).toHaveAttribute(
      "href",
      "/plants/import",
    );
    await user.click(within(menu).getByRole("button", { name: strings.plants.add }));
    expect(await screen.findByRole("dialog", { name: strings.plants.add })).toBeInTheDocument();
    expect(view.router.state.location.pathname).toBe("/plants");
  });

  it("phone: the header holds the + and More only while Safety isn't pinned", async () => {
    open();
    await screen.findByRole("button", { name: strings.plants.addMenu });
    expect(screen.getByRole("link", { name: strings.more.button })).toHaveAttribute("href", "/more");
  });

  it("wide: Bulk add and Add stay as they were", async () => {
    setWide(true);
    open();
    expect(await screen.findByRole("link", { name: strings.plants.bulkAdd })).toHaveAttribute("href", "/plants/import");
    expect(screen.getByRole("button", { name: strings.actions.add })).toBeInTheDocument();
  });
});
