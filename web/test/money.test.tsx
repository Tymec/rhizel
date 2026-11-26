import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomNav } from "../src/components/BottomNav";
import { SideNav } from "../src/components/SideNav";
import { formatMoney, parseMoney, useCurrency } from "../src/money";
import { mockApi, renderAt } from "./render";

const plain = (s: string) => s.replace(/[\s\u00a0\u202f]/g, " ");

afterEach(() => vi.unstubAllGlobals());

describe("formatMoney", () => {
  it("formats minor units for the locale (spaces normalised: Intl uses a no-break space)", () => {
    expect(plain(formatMoney(18640, "PLN", "pl-PL"))).toBe("186,40 zł");
    expect(plain(formatMoney(0, "EUR", "en-US"))).toBe("€0.00");
  });
});

describe("parseMoney", () => {
  it.each([
    ["186,40", "pl-PL", 18640],
    ["186.40", "pl-PL", 18640],
    ["186,40 zł", "pl-PL", 18640],
    ["1 234,50", "pl-PL", 123450],
    ["1\u00a0234,50", "pl-PL", 123450],
    ["1,234.50", "en-US", 123450],
    ["PLN 186,40", "pl-PL", 18640],
    ["€12.50", "en-US", 1250],
    ["1.234,50", "de-DE", 123450],
    ["1,234", "en-US", 123400],
    ["1.234", "de-DE", 123400],
    ["12", "pl-PL", 1200],
    ["12,5", "pl-PL", 1250],
    ["0,07", "pl-PL", 7],
  ])("reads %s (%s)", (text, locale, minor) => expect(parseMoney(text, locale)).toBe(minor));
  it.each(["", "abc", "-5", "-1,50", ",", "1,2,3", "12abc", "abc12"])("rejects %j", (text) =>
    expect(parseMoney(text, "pl-PL")).toBeNull(),
  );
});

describe("nav", () => {
  it("keeps Costs off the phone bar and on the side nav", async () => {
    mockApi({ "GET /api/me": { id: "u" }, "GET /api/tasks": [] });
    const { unmount } = renderAt(<BottomNav />, { path: "/", url: "/" });
    expect(await screen.findAllByRole("link")).toHaveLength(5);
    expect(screen.queryByRole("link", { name: "Costs" })).toBeNull();
    unmount();
    renderAt(<SideNav />, { path: "/", url: "/" });
    expect(await screen.findByRole("link", { name: "Costs" })).toBeInTheDocument();
  });
});

function Probe() {
  return <p>{useCurrency()}</p>;
}

describe("useCurrency", () => {
  it("guesses from the browser locale and saves it once when none is set", async () => {
    vi.stubGlobal("navigator", { ...navigator, language: "pl-PL" });
    const calls = mockApi({
      "GET /api/settings": { currency: null },
      "PATCH /api/settings": (b: unknown) => ({ currency: (b as { currency: string }).currency }),
    });
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("PLN")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ currency: "PLN" });
  });

  it("uses the setting and does not patch when it is set", async () => {
    const calls = mockApi({ "GET /api/settings": { currency: "EUR" } });
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("EUR")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });
});
