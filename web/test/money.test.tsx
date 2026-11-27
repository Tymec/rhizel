import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomNav } from "../src/components/BottomNav";
import { detailOf } from "../src/components/costs/rangeWords";
import { SideNav } from "../src/components/SideNav";
import { formatMoney, formatUnitPrice, parseMoney, useCurrency } from "../src/money";
import { mockApi, renderAt } from "./render";

const plain = (s: string) => s.replace(/[\s\u00a0\u202f]/g, " ");

afterEach(() => vi.unstubAllGlobals());

describe("formatMoney", () => {
  it("formats minor units for the locale (spaces normalised: Intl uses a no-break space)", () => {
    expect(plain(formatMoney(18640, "PLN", "pl-PL"))).toBe("186,40 zł");
    expect(plain(formatMoney(0, "EUR", "en-US"))).toBe("€0.00");
  });
});

describe("formatUnitPrice", () => {
  it("drops the decimals of a whole price, keeps 2, and shows up to 4", () => {
    expect(plain(formatUnitPrice(40, "PLN", "pl-PL"))).toBe("40 zł");
    expect(plain(formatUnitPrice(1.1, "PLN", "pl-PL"))).toBe("1,10 zł");
    expect(plain(formatUnitPrice(0.6543, "PLN", "pl-PL"))).toBe("0,6543 zł");
    expect(plain(formatUnitPrice(0.65432, "PLN", "pl-PL"))).toBe("0,6543 zł");
  });
});

describe("range words", () => {
  it("the range sheet's details, as on board PhoneRange", () => {
    const picker = { picker: true };
    expect(detailOf("this_month", "2026-11-01", "2026-11-26", picker)).toBe("1–26 Nov");
    expect(detailOf("last_month", "2026-10-01", "2026-10-31", picker)).toBe("October");
    expect(detailOf("last_12_months", "2025-12-01", "2026-11-26", picker)).toBe("Dec 2025 – Nov");
    expect(detailOf("this_year", "2026-01-01", "2026-11-26", picker)).toBe("2026");
    expect(detailOf("all", null, "2026-11-26", picker)).toBe("");
  });

  it("the pill names this month", () => {
    expect(detailOf("this_month", "2026-11-01", "2026-11-26")).toBe("November");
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
