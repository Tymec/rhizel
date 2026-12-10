import type { ActivityEntry } from "@rhizel/shared";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { entryLine, reasonText } from "../src/components/activityWords";
import { ReadingsCard } from "../src/components/care/ReadingsCard";
import { withUnit } from "../src/components/nodes/nodeWords";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const SYS = "11111111-1111-4111-8111-111111111111";
const time = "2026-12-01T10:00:00Z";

describe("measured values are rounded for people", () => {
  it("the readings card shows water to 1 decimal, pH and EC to 2", async () => {
    mockApi({
      "GET /api/readings/latest": {
        ph: { value: 6.12345, time },
        ec: { value: 1.45678, time },
        water_c: { value: 18.821, time },
      },
    });
    renderAt(<ReadingsCard scope={{ type: "system", id: SYS }} place="Tote" targets={{}} />, { path: "/", url: "/" });
    expect(await screen.findByText("18.8")).toBeInTheDocument();
    expect(screen.getByText("6.12")).toBeInTheDocument();
    expect(screen.getByText("1.46")).toBeInTheDocument();
  });

  it("history, place and offline lines round too", () => {
    expect(strings.timeline.reading(6.12345, 1.45678, 18.821)).toBe("Reading · pH 6.12, EC 1.46, 18.8 °C");
    expect(strings.care.readingLine(6.12345, 1.45678, "today")).toBe("pH 6.12 · EC 1.46 · today");
  });

  it("Activity rounds what was logged and why", () => {
    const entry = { action: "reading.add", data: { ph: 6.12345, water_c: 18.821 }, target: null };
    expect(entryLine(entry as unknown as ActivityEntry)).toContain("pH 6.12, Water °C 18.8");
    expect(reasonText({ metric: "water_c", value: 18.821, range: null })).toBe("Water °C 18.8, no target set");
  });

  it("a node's water temperature reads to 1 decimal", () => {
    expect(withUnit(18.821, "°C", "temperature", "water_temp")).toBe("18.8 °C");
    expect(withUnit(18.821, "°C", "temperature", "air_temp")).toBe("18.82 °C");
  });
});
