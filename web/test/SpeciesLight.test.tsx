import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SpeciesDetail } from "../src/pages/Species";
import { strings } from "../src/strings";
import { species } from "./fixtures";
import { mockApi, renderAt } from "./render";

const M = strings.species.metrics as { lux: string; dli: string };
const withLight = {
  ...species[0]!,
  profiles: { seedling: { lux: [10000, 30000], dli: [12, 30] } },
};
const open = async (s: unknown) => {
  const calls = mockApi({
    "GET /api/species/capsicum-chinense": s,
    "PUT /api/species/capsicum-chinense": (b: unknown) => ({ ...(s as object), ...(b as object) }),
  });
  renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
  return calls;
};
const stage = (name: string) => screen.getByText(name, { selector: "summary" }).closest("details") as HTMLElement;

describe("light ranges in the plant kind editor", () => {
  it("the read-only detail shows them", async () => {
    await open(withLight);
    await screen.findByText(M.lux);
    expect(screen.getByText("10000–30000")).toBeInTheDocument();
    expect(screen.getByText("12–30")).toBeInTheDocument();
  });

  it("editing a stage's lux and DLI saves them, and empty fields drop the key", async () => {
    const calls = await open(withLight);
    await userEvent.click(await screen.findByText(strings.actions.edit));
    const seedling = stage(strings.stages.seedling as string);
    const lo = within(seedling).getByLabelText(`${M.lux} ${strings.species.min}`);
    expect(lo).toHaveValue("10000");
    await userEvent.clear(lo);
    await userEvent.type(lo, "8000");
    const dliLo = within(seedling).getByLabelText(`${M.dli} ${strings.species.min}`);
    const dliHi = within(seedling).getByLabelText(`${M.dli} ${strings.species.max}`);
    await userEvent.clear(dliLo);
    await userEvent.clear(dliHi);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const profiles = (calls.find((c) => c.method === "PUT")!.body as { profiles: Record<string, object> }).profiles;
    expect(profiles.seedling).toEqual({ lux: [8000, 30000] });
  });

  it("min above max shows a plain message and blocks saving", async () => {
    await open(withLight);
    await userEvent.click(await screen.findByText(strings.actions.edit));
    const seedling = stage(strings.stages.seedling as string);
    const lo = within(seedling).getByLabelText(`${M.lux} ${strings.species.min}`);
    await userEvent.clear(lo);
    await userEvent.type(lo, "40000");
    expect(await screen.findByText(/Light \(lx\)/, { selector: "p[role=status]" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.actions.save })).toBeDisabled();
  });
});
