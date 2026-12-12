import { SpeciesSchema } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { NewSpecies, SpeciesDetail } from "../src/pages/Species";
import { strings } from "../src/strings";
import { species } from "./fixtures";
import { mockApi, renderAt } from "./render";

const K = strings.kinds;
const saved = (b: unknown) => ({ ...(b as object), source: "custom", edited: false });
const fern = {
  ...species[1]!,
  id: "boston-fern",
  names: { common: "Boston fern" },
  kind: "soil",
  stages: ["growing"],
  profiles: { default: { water_every_days: [2, 3], fertilize_every_days: 30 } },
  icon: "leafy",
  harvest: false,
};

async function open(extra: Record<string, unknown> = {}, url = "/settings/species/new") {
  const calls = mockApi({ "GET /api/species": [...species, fern], "POST /api/species": saved, ...extra });
  renderAt(<NewSpecies />, { path: "/settings/species/new", url });
  await screen.findByLabelText(K.name);
  return calls;
}
const posted = (calls: { method: string; body: unknown }[]) =>
  calls.find((c) => c.method === "POST")?.body as Record<string, any>;
const box = (label: string) => screen.getByRole("textbox", { name: label });

describe("short new kind form", () => {
  it("shows the four picks, with Leafy chosen, and no pH or EC for soil", async () => {
    await open();
    const group = screen.getByRole("radiogroup", { name: K.like });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual([
      "LeafyPothos, palm, fern",
      "SucculentCacti, aloe, jade",
      "FloweringOrchid, peace lily",
      "FoodHerbs, veg, fruit",
    ]);
    expect(within(group).getByRole("radio", { name: /Leafy/ })).toBeChecked();
    expect(box(`${K.water} ${strings.species.min}`)).toHaveValue("7");
    expect(box(`${K.water} ${strings.species.max}`)).toHaveValue("10");
    expect(screen.getByRole("button", { name: K.growsIn.soil })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText(`${strings.species.metrics.ph} ${strings.species.min}`)).toBeNull();
  });

  it("arrow keys move the pick", async () => {
    const user = userEvent.setup();
    await open();
    screen.getByRole("radio", { name: /Leafy/ }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: /Succulent/ })).toBeChecked();
    expect(box(`${K.water} ${strings.species.min}`)).toHaveValue("14");
  });

  it("a pick fills the care, and a field the grower changed stays", async () => {
    const user = userEvent.setup();
    const calls = await open();
    await user.type(screen.getByLabelText(K.name), "Kentia palm");
    const min = box(`${K.water} ${strings.species.min}`);
    await user.clear(min);
    await user.type(min, "4");
    await user.click(screen.getByRole("button", { name: K.lights.low }));
    await user.click(screen.getByRole("radio", { name: /Food/ }));
    // The water line is the grower's now (both boxes); the other lines still follow the pick.
    expect(min).toHaveValue("4");
    expect(box(`${K.water} ${strings.species.max}`)).toHaveValue("10");
    expect(screen.getByRole("button", { name: K.lights.low })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: K.submit }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    const body = posted(calls);
    expect(SpeciesSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ icon: "herb", harvest: true });
    expect(body.profiles.default).toMatchObject({ water_every_days: [4, 10], light: "low", fertilize_every_days: 14 });
  });

  it("sends the id, icon, stages, harvest and care of the pick", async () => {
    const user = userEvent.setup();
    const calls = await open();
    await user.type(screen.getByLabelText(K.name), "Kentia palm");
    await user.click(screen.getByRole("radio", { name: /Succulent/ }));
    await user.click(screen.getByRole("button", { name: K.submit }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    const body = posted(calls);
    expect(SpeciesSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      id: "kentia-palm",
      names: { common: "Kentia palm" },
      kind: "soil",
      icon: "cactus",
      stages: ["growing", "dormant"],
      harvest: false,
    });
    expect(body.profiles.default).toMatchObject({
      water_every_days: [14, 21],
      light: "direct",
      fertilize_every_days: 60,
    });
    expect(body.profiles.dormant).toMatchObject({ water_every_days: [28, 42] });
    expect(body.profiles.default.ph).toBeUndefined();
  });

  it("Grows in water adds pH and EC", async () => {
    const user = userEvent.setup();
    const calls = await open();
    await user.type(screen.getByLabelText(K.name), "Pothos");
    await user.click(screen.getByRole("button", { name: K.growsIn.hydro }));
    expect(screen.getAllByLabelText(`${strings.species.metrics.ph} ${strings.species.min}`)[0]).toHaveValue("5.8");
    await user.click(screen.getByRole("button", { name: K.submit }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toMatchObject({ kind: "hydro" });
    expect(posted(calls).profiles.default).toMatchObject({ ph: [5.8, 6.5], ec: [0.6, 1.2] });
  });

  it("?grows=water starts on Water", async () => {
    await open({}, "/settings/species/new?grows=water");
    expect(screen.getByRole("button", { name: K.growsIn.hydro })).toHaveAttribute("aria-pressed", "true");
  });

  it("Copy care from fills the details from another kind", async () => {
    const user = userEvent.setup();
    const calls = await open();
    await user.type(screen.getByLabelText(K.name), "My fern");
    await user.selectOptions(screen.getByLabelText(K.copy), "boston-fern");
    expect(box(`${K.water} ${strings.species.min}`)).toHaveValue("2");
    await user.click(screen.getByRole("radio", { name: /Food/ })); // copied values are the grower's now
    expect(box(`${K.water} ${strings.species.min}`)).toHaveValue("2");
    await user.click(screen.getByRole("button", { name: K.submit }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toMatchObject({ icon: "leafy", stages: ["growing"], harvest: false });
    expect(posted(calls).profiles.default).toMatchObject({ water_every_days: [2, 3], fertilize_every_days: 30 });
  });

  it("Copy care from can be set back to none, and keeps what was copied", async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByRole("option", { name: "Boston fern" });
    await user.selectOptions(screen.getByLabelText(K.copy), "boston-fern");
    expect(screen.getByLabelText(K.copy)).toHaveValue("boston-fern");
    await user.selectOptions(screen.getByLabelText(K.copy), "");
    expect(screen.getByLabelText(K.copy)).toHaveValue("");
    expect(box(`${K.water} ${strings.species.min}`)).toHaveValue("2");
  });

  it("+ more shows the other stages", async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.queryByText(strings.stages.fruiting!)).toBeNull();
    await user.click(screen.getByRole("button", { name: K.moreStages }));
    expect(screen.getByText(strings.stages.fruiting!)).toBeInTheDocument();
  });

  it("says in plain words why Add kind is off", async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByLabelText(K.name), "Kentia palm");
    const min = box(`${K.water} ${strings.species.min}`);
    await user.clear(min);
    await user.type(min, "12");
    expect(screen.getByText(K.problems.order(K.water))).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: K.submit })).toBeDisabled();
  });

  it("lists Copy care from by name, and keeps Icon and Stages as plain groups", async () => {
    await open();
    const names = within(screen.getByLabelText(K.copy))
      .getAllByRole("option")
      .slice(1)
      .map((o) => o.textContent ?? "");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(screen.getByRole("group", { name: strings.species.icon }).tagName).toBe("DIV");
    expect(screen.getByRole("group", { name: strings.species.stages }).tagName).toBe("DIV");
  });

  it("still offers the kind that is there when the name is taken", async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByLabelText(K.name), "Boston fern");
    expect(screen.getByText(strings.kinds.exists, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: strings.species.pickExisting("Boston fern") })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: K.submit })).toBeDisabled();
  });
});

describe("editing a kind", () => {
  it("keeps the full form", async () => {
    mockApi({ "GET /api/species/capsicum-chinense": species[0] });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await userEvent.click(await screen.findByText(strings.actions.edit));
    expect(screen.getByLabelText(strings.species.commonName)).toBeInTheDocument();
    expect(screen.getByLabelText(strings.species.seedLife)).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: K.like })).toBeNull();
  });
});
