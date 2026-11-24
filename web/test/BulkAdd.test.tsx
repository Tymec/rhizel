import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BulkAdd } from "../src/pages/BulkAdd";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const row = (line: number, name: string, errors: string[] = [], warnings: string[] = []) => ({
  line,
  input: {
    line,
    name,
    species: "pepper",
    cultivar: "",
    origin: "",
    where: "Tote",
    stage: "fruiting",
    since: "",
    notes: "",
  },
  plant: errors.length ? null : { name, species_id: "capsicum-annuum", origin: "bought" },
  errors,
  warnings,
});

describe("BulkAdd", () => {
  it("a chosen file fills the list and names itself", async () => {
    mockApi({});
    renderAt(<BulkAdd />, { path: "/plants/import", url: "/plants/import" });
    const input = screen.getByLabelText(strings.bulk.chooseFile);
    await userEvent.upload(input, new File(["name,species\nPepper 1,pepper"], "plants.csv", { type: "text/csv" }));
    expect(await screen.findByText(strings.bulk.fileChosen("plants.csv"))).toBeInTheDocument();
    expect(screen.getByLabelText(strings.bulk.paste)).toHaveValue("name,species\nPepper 1,pepper");
  });

  it("shows errors per line and blocks import", async () => {
    const user = userEvent.setup();
    mockApi({
      "POST /api/plants/import/preview": {
        format: "csv",
        errors: [],
        rows: [row(2, "Pepper 1"), row(3, "Mystery", ["Unknown species: mystery"], [])],
      },
    });
    renderAt(<BulkAdd />, { path: "/plants/import", url: "/plants/import" });
    await user.type(screen.getByLabelText(strings.bulk.paste), "name,species");
    await user.click(screen.getByRole("button", { name: strings.bulk.preview }));
    const bad = await screen.findByRole("row", { name: /Mystery/ });
    expect(within(bad).getByText(/Unknown species/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.bulk.importN(2) })).toBeDisabled();
    expect(screen.getByLabelText(strings.bulk.paste)).toHaveValue("name,species");
  });

  it("imports when the preview is clean", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "POST /api/plants/import/preview": { format: "csv", errors: [], rows: [row(2, "Pepper 1"), row(3, "Pepper 2")] },
      "POST /api/plants/import": { created: 2 },
    });
    renderAt(<BulkAdd />, { path: "/plants/import", url: "/plants/import" });
    await user.type(screen.getByLabelText(strings.bulk.paste), "name,species");
    await user.click(screen.getByRole("button", { name: strings.bulk.preview }));
    await user.click(await screen.findByRole("button", { name: strings.bulk.importN(2) }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/plants/import")).toBe(true));
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });
});
