import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { createMemoryRouter, RouterProvider, useNavigate } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Row, Segmented, TopBar, useStoredChoice } from "../src/components/kit";
import { Sheet, useSheetCompanion } from "../src/components/Sheet";
import { Stepper } from "../src/components/Stepper";
import { Tile } from "../src/components/Tile";
import { ToastProvider, useToast } from "../src/components/Toast";
import { strings } from "../src/strings";
import { setWide } from "./media";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

function StepperHarness({
  start,
  ...rest
}: {
  start: number;
  step: number;
  min: number;
  max: number;
  decimals?: 0 | 1;
  quick?: number[];
}) {
  const [v, setV] = useState(start);
  return <Stepper id="s" label="pH" value={v} onChange={setV} {...rest} />;
}

describe("Stepper", () => {
  it("stepper clamps and steps", async () => {
    render(<StepperHarness start={6.1} step={0.1} min={3} max={6.3} decimals={1} />);
    const plus = screen.getByRole("button", { name: "More pH" });
    for (let i = 0; i < 3; i++) await userEvent.click(plus);
    expect(screen.getByTestId("stepper-s-value")).toHaveTextContent("6.3");
    expect(plus).toBeDisabled();
  });

  it("stepper quick chips add", async () => {
    render(<StepperHarness start={25} step={5} min={0} max={5000} quick={[10, 50]} />);
    await userEvent.click(screen.getByRole("button", { name: "+50" }));
    expect(screen.getByTestId("stepper-s-value")).toHaveTextContent("75");
  });
});

describe("Sheet", () => {
  function Harness({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <Sheet
          open={open}
          title="Harvest"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <button type="button">Inside</button>
        </Sheet>
      </>
    );
  }

  it("sheet closes on Escape and returns focus", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByRole("button", { name: "Open" });
    await userEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Harvest" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("marks sheet-body data-scrolled when scrolled and resets on reopen", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const body = screen.getByRole("dialog", { name: "Harvest" }).querySelector(".sheet-body") as HTMLElement;
    expect(body).not.toHaveAttribute("data-scrolled");
    fireEvent.scroll(body, { target: { scrollTop: 24 } });
    expect(body).toHaveAttribute("data-scrolled", "true");
    fireEvent.scroll(body, { target: { scrollTop: 0 } });
    expect(body).not.toHaveAttribute("data-scrolled");
    fireEvent.scroll(body, { target: { scrollTop: 24 } });
    expect(body).toHaveAttribute("data-scrolled", "true");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const reopenedBody = screen.getByRole("dialog", { name: "Harvest" }).querySelector(".sheet-body") as HTMLElement;
    expect(reopenedBody).not.toHaveAttribute("data-scrolled");
  });
});

function ShowButton({ undo }: { undo?: () => void }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.show("Saved", undo)}>
      Show
    </button>
  );
}

describe("Toast", () => {
  it("toast undo runs once and hides", async () => {
    const undo = vi.fn();
    render(
      <ToastProvider>
        <ShowButton undo={undo} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("toast hides after 6 seconds", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ShowButton />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    act(() => vi.advanceTimersByTime(5900));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole("status")).not.toHaveTextContent("Saved");
  });

  it("undo survives navigation", async () => {
    const undo = vi.fn();
    function PageA() {
      const toast = useToast();
      const navigate = useNavigate();
      return (
        <button
          type="button"
          onClick={() => {
            toast.show("Harvest logged", undo);
            navigate("/b");
          }}
        >
          Save and leave
        </button>
      );
    }
    const router = createMemoryRouter(
      [
        { path: "/a", element: <PageA /> },
        { path: "/b", element: <p>Page B</p> },
      ],
      { initialEntries: ["/a"] },
    );
    render(
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save and leave" }));
    expect(screen.getByText("Page B")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
  });
});

describe("Segmented and Tile", () => {
  function Choice() {
    const [v, setV] = useStoredChoice<"a" | "b">("rz-test", "a");
    return (
      <Segmented
        label="Group by"
        value={v}
        onChange={setV}
        options={[
          { value: "a", label: "By time" },
          { value: "b", label: "By task" },
        ]}
      />
    );
  }

  it("segmented remembers its choice", async () => {
    const { unmount } = render(<Choice />);
    await userEvent.click(screen.getByRole("button", { name: "By task" }));
    expect(screen.getByRole("button", { name: "By task" })).toHaveAttribute("aria-pressed", "true");
    unmount();
    render(<Choice />);
    expect(screen.getByRole("button", { name: "By task" })).toHaveAttribute("aria-pressed", "true");
  });

  it("tile marks overdue and due soon", () => {
    const { rerender } = render(<Tile icon="top_up" label="Top up" sub="2 d late" status="due" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: /Top up/ })).toHaveAttribute("data-status", "due");
    rerender(<Tile icon="top_up" label="Top up" sub="due in 2 d" status="soon" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: /Top up/ })).toHaveAttribute("data-status", "soon");
  });
});

describe("Toast failures", () => {
  it("a failing undo says so", async () => {
    render(
      <ToastProvider>
        <ShowButton undo={() => Promise.reject(new Error("offline"))} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/Couldn't undo/)).toBeInTheDocument();
  });
});

describe("TopBar", () => {
  it("top bar is a breadcrumb on wide", () => {
    setWide(true);
    const router = createMemoryRouter([
      { path: "/", element: <TopBar backTo="/plants" backLabel="Plants" title="Habanero 1" /> },
    ]);
    render(<RouterProvider router={router} />);
    const crumbs = screen.getByRole("navigation", { name: strings.breadcrumb });
    expect(within(crumbs).getByRole("link", { name: "Plants" })).toHaveAttribute("href", "/plants");
    expect(crumbs).toHaveTextContent("Habanero 1");
  });
});

describe("Sheet on wide screens", () => {
  function Typing() {
    const [v, setV] = useState("");
    return <input aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} />;
  }

  it("sheet opens as a dialog on wide", async () => {
    setWide(true);
    const onClose = vi.fn();
    render(
      <Sheet open title="Harvest" onClose={onClose}>
        <p>Body</p>
      </Sheet>,
    );
    expect(screen.getByRole("dialog")).toHaveClass("dialog");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.close }));
    expect(onClose).toHaveBeenCalled();
  });

  it("switching to wide keeps the sheet's input", async () => {
    render(
      <Sheet open title="Room" onClose={() => {}}>
        <Typing />
      </Sheet>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "abc");
    act(() => setWide(true));
    expect(screen.getByRole("dialog")).toHaveClass("dialog");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("abc");
  });

  it("footer renders after the body", () => {
    render(
      <Sheet open title="Move" onClose={() => {}} footer={<button type="button">Move here</button>}>
        <p>Body</p>
      </Sheet>,
    );
    expect(screen.getByRole("button", { name: "Move here" }).closest(".sheet-foot")).not.toBeNull();
  });

  it("onDone puts Done in the foot on every size, an X in the head, and Escape cancels", async () => {
    setWide(false);
    const onDone = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <Sheet open title="Pick time" onClose={onClose} onDone={onDone}>
        <p>Wheels</p>
      </Sheet>,
    );
    const phoneDone = screen.getByRole("button", { name: strings.actions.done });
    expect(phoneDone.closest(".sheet-foot")).not.toBeNull();
    expect(screen.getByRole("button", { name: strings.actions.close }).closest(".sheet-head")).not.toBeNull();
    await userEvent.click(phoneDone);
    expect(onDone).toHaveBeenCalledTimes(1);

    setWide(true);
    rerender(
      <Sheet open title="Pick time" onClose={onClose} onDone={onDone}>
        <p>Wheels</p>
      </Sheet>,
    );
    const wideDone = screen.getByRole("button", { name: strings.actions.done });
    expect(wideDone.closest(".sheet-foot")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);

    rerender(
      <Sheet open title="Pick time" onClose={onClose} onDone={onDone} footer={<button type="button">Custom</button>}>
        <p>Wheels</p>
      </Sheet>,
    );
    expect(screen.getByRole("button", { name: "Custom" }).closest(".sheet-foot")).not.toBeNull();
    expect(screen.queryByRole("button", { name: strings.actions.done })).toBeNull();
  });
});

describe("Row", () => {
  it("supports chevron and danger styling", async () => {
    const onClick = vi.fn();
    render(<Row title="End plant" chevron danger onClick={onClick} />);
    const btn = screen.getByRole("button", { name: "End plant" });
    expect(btn).toHaveClass("kit-row", "kit-row-danger");
    expect(btn.querySelector(".kit-row-chevron")).not.toBeNull();
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Row current", () => {
  it("marks the row as the current one", () => {
    render(<Row title="Habanada" current onClick={() => {}} />);
    const btn = screen.getByRole("button", { name: "Habanada" });
    expect(btn).toHaveAttribute("aria-current", "true");
    expect(btn).toHaveClass("kit-row-current");
  });
});

describe("Row radio", () => {
  it("ticks only the chosen row, not just colours it", () => {
    render(
      <div role="radiogroup" aria-label="Pick">
        <Row title="A" radio current onClick={() => {}} />
        <Row title="B" radio onClick={() => {}} />
      </div>,
    );
    expect(screen.getByRole("radio", { name: "A" }).querySelector(".kit-row-check")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "B" }).querySelector(".kit-row-check")).toBeNull();
  });
});

describe("Stacked sheets", () => {
  it("escape closes only the top sheet", async () => {
    const lower = vi.fn();
    const upper = vi.fn();
    render(
      <>
        <Sheet open title="Note" onClose={lower}>
          <p>a</p>
        </Sheet>
        <Sheet open title="Search" onClose={upper}>
          <p>b</p>
        </Sheet>
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
  });

  it("escape closes a companion pane before its owner sheet", async () => {
    const closeSheet = vi.fn();
    const closeCompanion = vi.fn();
    function WithCompanion() {
      const [showPeer, setShowPeer] = useState(true);
      const ref = useRef<HTMLElement>(null);
      useSheetCompanion(
        ref,
        () => {
          closeCompanion();
          setShowPeer(false);
        },
        showPeer,
      );
      return (
        <>
          <p>Form</p>
          {showPeer && (
            <aside ref={ref} aria-label="Receipt">
              <button type="button">Remove</button>
            </aside>
          )}
        </>
      );
    }
    render(
      <Sheet open title="Purchase" onClose={closeSheet}>
        <WithCompanion />
      </Sheet>,
    );
    await userEvent.keyboard("{Escape}");
    expect(closeCompanion).toHaveBeenCalledTimes(1);
    expect(closeSheet).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(closeSheet).toHaveBeenCalledTimes(1);
  });
});

describe("Sheet focus", () => {
  it("focus goes to the page heading when the opener is gone", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      const [opener, setOpener] = useState(true);
      return (
        <main>
          <h1>Habanero 1</h1>
          {opener && (
            <button type="button" onClick={() => setOpen(true)}>
              Note
            </button>
          )}
          <button type="button" onClick={() => setOpener(false)}>
            Hide
          </button>
          <Sheet open={open} title="Note" onClose={() => setOpen(false)}>
            <button type="button" onClick={() => setOpener(false)}>
              Remove opener
            </button>
          </Sheet>
        </main>
      );
    }
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "Note" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove opener" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("heading", { name: "Habanero 1" })).toHaveFocus();
  });
});
