import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useNotWatched } from "../src/api/careQueries";
import {
  useApplyTemplate,
  useDeleteTemplate,
  useNodes,
  useNodeTemplates,
  usePatchNodePot,
  useSaveTemplate,
} from "../src/api/nodeQueries";
import { useAnswerDryLevel } from "../src/api/plantQueries";
import { OWN_TEMPLATE_ID, ownTemplate, pot, templateList } from "./nodeFixtures";
import { mockApi, renderAt } from "./render";

function Probe() {
  const templates = useNodeTemplates();
  const nodes = useNodes();
  const save = useSaveTemplate();
  const del = useDeleteTemplate();
  const apply = useApplyTemplate();
  const nodePot = usePatchNodePot(pot.id);
  const notWatched = useNotWatched();
  const dry = useAnswerDryLevel("p1");
  return (
    <>
      <p data-testid="names">{templates.data?.map((t) => t.name).join(",")}</p>
      <p data-testid="not-watched">{notWatched.data?.length}</p>
      <p data-testid="nodes">{nodes.data?.length}</p>
      <button type="button" onClick={() => save.mutate({ id: null, body: { name: "New" } })}>
        Create
      </button>
      <button type="button" onClick={() => save.mutate({ id: OWN_TEMPLATE_ID, body: { name: "Renamed" } })}>
        Patch
      </button>
      <button type="button" onClick={() => del.mutate(OWN_TEMPLATE_ID)}>
        Delete
      </button>
      <button type="button" onClick={() => apply.mutate({ template: { id: OWN_TEMPLATE_ID }, node_ids: [pot.id] })}>
        Apply
      </button>
      <button type="button" onClick={() => nodePot.mutate({ button: "fed" })}>
        Button
      </button>
      <button type="button" onClick={() => dry.mutate("accept")}>
        Accept
      </button>
    </>
  );
}

function routes(counts: Record<string, number>) {
  const hit = (k: string, v: unknown) => () => {
    counts[k] = (counts[k] ?? 0) + 1;
    return v;
  };
  return {
    "GET /api/node-templates": hit("templates", templateList),
    "GET /api/nodes": hit("nodes", [pot]),
    "GET /api/care/not-watched": hit("notWatched", []),
    "POST /api/node-templates": ownTemplate,
    "PATCH /api/node-templates/33333333-3333-4333-8333-333333333333": { template: ownTemplate, nodes: [] },
    "DELETE /api/node-templates/33333333-3333-4333-8333-333333333333": undefined,
    "POST /api/node-templates/apply": { nodes: [] },
    "PATCH /api/nodes/rz-pot-9f04e1/pot": pot,
    "POST /api/plants/p1/dry-level/accept": { id: "p1" },
  };
}

describe("node template hooks", () => {
  it("lists the built-ins first, then the grower's own", async () => {
    mockApi(routes({}));
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("Soil pot,Hydroculture,Kratky,Water culture,Big terracotta")).toBeInTheDocument();
  });

  it("reads the not-watched pots", async () => {
    const counts: Record<string, number> = {};
    mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    await waitFor(() => expect(screen.getByTestId("not-watched")).toHaveTextContent("0"));
  });

  it.each([
    ["Create", "POST", "/api/node-templates"],
    ["Patch", "PATCH", `/api/node-templates/${OWN_TEMPLATE_ID}`],
    ["Delete", "DELETE", `/api/node-templates/${OWN_TEMPLATE_ID}`],
    ["Apply", "POST", "/api/node-templates/apply"],
    ["Button", "PATCH", `/api/nodes/${pot.id}/pot`],
  ])("%s sends the request and refreshes the list and the nodes", async (label, method, path) => {
    const counts: Record<string, number> = {};
    const calls = mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    await screen.findByText("Soil pot,Hydroculture,Kratky,Water culture,Big terracotta");
    const templatesBefore = counts.templates ?? 0;
    const nodesBefore = counts.nodes ?? 0;
    const notWatchedBefore = counts.notWatched ?? 0;
    await userEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === method && c.path === path)).toBe(true);
      expect(counts.nodes).toBeGreaterThan(nodesBefore);
      expect(counts.notWatched).toBeGreaterThan(notWatchedBefore);
      if (label !== "Button") expect(counts.templates).toBeGreaterThan(templatesBefore);
    });
  });

  it("answering a dry level suggestion posts to the plant", async () => {
    const calls = mockApi(routes({}));
    renderAt(<Probe />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/plants/p1/dry-level/accept")).toBe(true));
  });
});
