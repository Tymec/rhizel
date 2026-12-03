import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SpeciesDetail } from "../src/pages/Species";
import { strings } from "../src/strings";
import { species } from "./fixtures";
import { mockApi, renderAt } from "./render";

const pepper = { ...species[0]!, seed_life_years: 3 };

describe("species seed life", () => {
  it("shows the seed life and saves a cleared one as null", async () => {
    const calls = mockApi({
      "GET /api/species/capsicum-chinense": pepper,
      "PUT /api/species/capsicum-chinense": (b: unknown) => ({ ...pepper, ...(b as object) }),
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await userEvent.click(await screen.findByText(strings.actions.edit));
    const field = screen.getByLabelText(strings.species.seedLife);
    expect(field).toHaveValue("3");
    await userEvent.clear(field);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ seed_life_years: null }),
    );
  });

  it("the Grown for harvest box sends its state", async () => {
    const calls = mockApi({
      "GET /api/species/capsicum-chinense": pepper,
      "PUT /api/species/capsicum-chinense": (b: unknown) => ({ ...pepper, ...(b as object) }),
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await userEvent.click(await screen.findByText(strings.actions.edit));
    const box = screen.getByRole("checkbox", { name: new RegExp(strings.species.harvest) });
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ harvest: false }));
  });

  it("can switch Grown for harvest back on", async () => {
    const off = { ...pepper, harvest: false };
    const calls = mockApi({
      "GET /api/species/capsicum-chinense": off,
      "PUT /api/species/capsicum-chinense": (b: unknown) => ({ ...off, ...(b as object) }),
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await userEvent.click(await screen.findByText(strings.actions.edit));
    const box = screen.getByRole("checkbox", { name: new RegExp(strings.species.harvest) });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ harvest: true }));
  });
});
