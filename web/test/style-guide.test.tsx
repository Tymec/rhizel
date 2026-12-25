import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ICON_MEANINGS } from "../src/components/iconMeanings";
import { ICON_NAMES, Icon } from "../src/components/icons";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const G = strings.styleGuide;
const base = {
  "GET /api/settings": { timezone: "UTC", developer_mode: true },
  "GET /api/notify": { push: { devices: [] } },
  "GET /api/feedback": [],
  "GET /api/dev/sims": [],
  "GET /api/nodes": [],
};
const open = () => {
  mockApi(base);
  renderAt(<Settings section="developer" page="style-guide" />, {
    path: "/settings/developer/style-guide",
    url: "/settings/developer/style-guide",
  });
};
const tab = (name: string) => userEvent.click(screen.getByRole("button", { name }));

afterEach(() => document.documentElement.removeAttribute("style"));

describe("the style guide", () => {
  it("is one tap away on the Developer page", async () => {
    mockApi(base);
    renderAt(<Settings section="developer" />, { path: "/settings/developer", url: "/settings/developer" });
    expect(await screen.findByRole("link", { name: new RegExp(G.title) })).toHaveAttribute(
      "href",
      "/settings/developer/style-guide",
    );
  });

  it("Basics shows the values the app uses right now, not a copy of them", async () => {
    document.documentElement.style.setProperty("--t18", "19px");
    document.documentElement.style.setProperty("--bg", "#123456");
    open();
    expect(await screen.findByRole("heading", { name: G.title })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: G.text.title })).getByText(/19 px/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: G.colours.title })).getByText("#123456")).toBeInTheDocument();
  });

  it("Parts shows the real parts, and they work", async () => {
    open();
    await tab(G.tabs.parts);
    const region = screen.getByRole("region", { name: G.parts.toggle.title });
    const sw = within(region).getAllByRole("switch")[0]!;
    const before = sw.getAttribute("aria-checked");
    await userEvent.click(sw);
    expect(sw).not.toHaveAttribute("aria-checked", before);
    await userEvent.click(screen.getByRole("button", { name: G.parts.dialogs.ending }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: G.demo.endPlant })).toHaveClass(
      "button-danger",
    );
  });

  it("Icons shows every icon with its meaning", async () => {
    open();
    await tab(G.tabs.icons);
    const list = screen.getByRole("region", { name: G.icons.title });
    for (const n of ICON_NAMES) expect(within(list).getByText(ICON_MEANINGS[n])).toBeInTheDocument();
  });

  it("Vocabulary shows the words the app uses", async () => {
    open();
    await tab(G.tabs.words);
    for (const [word] of G.words.list) expect(screen.getByText(word)).toBeInTheDocument();
  });
});

describe("one icon, one meaning", () => {
  it("no two icons mean the same", () => {
    const seen = Object.values(ICON_MEANINGS).map((m) => m.toLowerCase());
    expect(seen.filter((m, i) => seen.indexOf(m) !== i)).toEqual([]);
  });

  it("no two icons look the same", () => {
    const byDrawing = new Map<string, string[]>();
    for (const n of ICON_NAMES) {
      const { container, unmount } = render(<Icon name={n} />);
      const d = container.querySelector("svg")!.innerHTML;
      byDrawing.set(d, [...(byDrawing.get(d) ?? []), n]);
      unmount();
    }
    expect([...byDrawing.values()].filter((names) => names.length > 1)).toEqual([]);
  });
});
