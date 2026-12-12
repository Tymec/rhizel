import type { CareStatus } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { focusOf } from "../src/pages/plant/focus";

const TODAY = "2026-12-10";
const k = (kind: string, over: Partial<CareStatus> = {}) =>
  ({
    kind,
    rule_id: `r-${kind}`,
    every_days: 3,
    learned: false,
    text: null,
    last_done: "2026-12-01",
    due: null,
    state: "ok",
    ...over,
  }) as CareStatus;
const group = (type: "plant" | "system", ...kinds: CareStatus[]) => ({
  scope: { type, id: `${type}-1`, name: `${type} 1` },
  kinds,
});

describe("focusOf", () => {
  it("puts the most days late first, then the primary care order", () => {
    const r = focusOf(
      [
        group(
          "system",
          k("water", { state: "overdue", due: "2026-12-10" }),
          k("fertilize", { state: "overdue", due: "2026-12-07" }),
          k("rotate", { state: "overdue", due: "2026-12-07" }),
        ),
      ],
      TODAY,
    );
    expect(r.focus?.k.kind).toBe("fertilize");
    expect(r.upcoming.map((u) => u.k.kind)).toEqual(["rotate", "water"]);
  });

  it("due today wins over a due-soon reminder", () => {
    const r = focusOf(
      [
        group(
          "plant",
          k("water", { state: "overdue", due: TODAY }),
          k("fertilize", { state: "soon", due: "2026-12-11" }),
        ),
      ],
      TODAY,
    );
    expect(r.focus?.k.kind).toBe("water");
    expect(r.upcoming.map((u) => u.k.kind)).toEqual(["fertilize"]);
  });

  it("ignores paused and no-reminder kinds", () => {
    const r = focusOf(
      [
        group(
          "plant",
          k("water", { state: "overdue", due: TODAY, paused: { reason: "resting", until: null } }),
          k("prune", { state: "none", due: null }),
        ),
      ],
      TODAY,
    );
    expect(r).toEqual({ focus: null, upcoming: [], nothing: null });
  });

  it("with nothing due, offers the soonest as the nothing line", () => {
    const r = focusOf(
      [group("plant", k("fertilize", { due: "2026-12-19" }), k("water", { state: "soon", due: "2026-12-13" }))],
      TODAY,
    );
    expect(r.focus).toBeNull();
    expect(r.nothing?.k.kind).toBe("water");
    expect(r.upcoming.map((u) => u.k.kind)).toEqual(["water", "fertilize"]);
  });

  it("lists at most four upcoming, soonest first", () => {
    const kinds = ["water", "fertilize", "prune", "repot", "rotate", "mist"].map((kind, i) =>
      k(kind, { due: `2026-12-${20 - i}` }),
    );
    const r = focusOf([group("plant", ...kinds)], TODAY);
    expect(r.upcoming.map((u) => u.k.kind)).toEqual(["mist", "rotate", "repot", "prune"]);
  });
});
