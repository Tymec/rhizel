import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

describe("Settings", () => {
  it("timezone can be changed in settings", async () => {
    const calls = mockApi({ "GET /api/settings": { timezone: "UTC" }, "PATCH /api/settings": { timezone: "Europe/Warsaw" } });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    const select = await screen.findByLabelText(strings.settings.timezone);
    await waitFor(() => expect(select).toHaveValue("UTC"));
    await userEvent.selectOptions(select, "Europe/Warsaw");
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ timezone: "Europe/Warsaw" }));
  });
});
