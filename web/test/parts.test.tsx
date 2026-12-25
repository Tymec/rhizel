import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../src/components/parts/Button";
import { Confirm } from "../src/components/parts/Confirm";
import { Options } from "../src/components/parts/Options";
import { SearchField } from "../src/components/parts/Search";
import { CardFoot, Section } from "../src/components/parts/Section";
import { SettingRow } from "../src/components/parts/SettingRow";
import { State } from "../src/components/parts/State";
import { Tiles } from "../src/components/parts/Tiles";
import { Switch } from "../src/components/Switch";

const show = (ui: ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("Button", () => {
  it("is a plain button that never submits a form by accident", async () => {
    const onClick = vi.fn();
    show(<Button onClick={onClick}>Add plant</Button>);
    const b = screen.getByRole("button", { name: "Add plant" });
    expect(b).toHaveAttribute("type", "button");
    await userEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is a link when it leads somewhere", () => {
    show(
      <Button look="main" icon="plus" to="/plants/new">
        Add plant
      </Button>,
    );
    expect(screen.getByRole("link", { name: "Add plant" })).toHaveAttribute("href", "/plants/new");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("State", () => {
  it.each(["warn", "danger", "ok", "wait"] as const)("%s is announced", (kind) => {
    show(<State kind={kind} title="Tank is low" text="Fill it today" />);
    expect(within(screen.getByRole("status")).getByRole("heading", { name: "Tank is low" })).toBeInTheDocument();
  });

  it("something to do is not announced", () => {
    show(<State kind="todo" title="Move 3 sprouts" />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("heading", { name: "Move 3 sprouts" })).toBeInTheDocument();
  });

  it("leads somewhere as one link, and a warning still is announced", () => {
    show(<State kind="danger" title="Pump is off" text="A leak was found" to="/safety" />);
    const link = within(screen.getByRole("status")).getByRole("link", { name: /Pump is off/ });
    expect(link).toHaveAttribute("href", "/safety");
    expect(link).toHaveTextContent("A leak was found");
  });

  it("holds its own button", () => {
    show(<State kind="wait" title="Checking" action={<Button>Stop</Button>} />);
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });
});

describe("Section", () => {
  it("is a region named by its heading alone", () => {
    show(
      <Section title="Kitchen" meta="4 plants" action={<Button>Add</Button>}>
        <CardFoot label="Show all 12" onClick={() => {}} />
      </Section>,
    );
    const region = screen.getByRole("region", { name: "Kitchen" });
    expect(region).toHaveTextContent("4 plants");
    expect(within(region).getByRole("button", { name: "Show all 12" })).toBeInTheDocument();
  });
});

const FITS = [
  { value: "fill", label: "Fill", text: "Cuts the edges" },
  { value: "fit", label: "Fit" },
  { value: "stretch", label: "Stretch" },
];

describe.each(["Options", "Tiles"] as const)("%s", (part) => {
  function Harness({ start = "fill", onPick }: { start?: string; onPick?: (v: string) => void }) {
    const [value, setValue] = useState(start);
    const pick = (v: string) => {
      setValue(v);
      onPick?.(v);
    };
    return part === "Options" ? (
      <Options label="Photos" value={value} options={FITS} onChange={pick} />
    ) : (
      <Tiles
        label="Photos"
        value={value}
        options={FITS.map((o) => ({ value: o.value, label: o.label, picture: <svg /> }))}
        onChange={pick}
        columns={3}
      />
    );
  }

  it("is one radio group that arrow keys move through", async () => {
    show(<Harness />);
    const group = screen.getByRole("radiogroup", { name: "Photos" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    await userEvent.tab();
    expect(screen.getByRole("radio", { name: /^Fill/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Fit" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Fit" })).toBeChecked();
    await userEvent.tab();
    expect(group).not.toContainElement(document.activeElement as HTMLElement);
  });

  it("answers a tap, and two groups on a page don't share a choice", async () => {
    const onPick = vi.fn();
    show(
      <>
        <Harness onPick={onPick} />
        <Harness start="stretch" />
      </>,
    );
    await userEvent.click(screen.getAllByRole("radio", { name: "Fit" })[0]!);
    expect(onPick).toHaveBeenCalledExactlyOnceWith("fit");
    expect(screen.getAllByRole("radio", { name: "Stretch" })[1]).toBeChecked();
  });
});

it("Tiles can start with nothing chosen", () => {
  show(
    <Tiles
      label="Look"
      value={null}
      options={[{ value: "1", label: "Dying", picture: null }]}
      onChange={() => {}}
      columns={5}
    />,
  );
  expect(screen.getByRole("radio", { name: "Dying" })).not.toBeChecked();
});

it("SearchField clears itself and keeps the focus", async () => {
  function Harness() {
    const [q, setQ] = useState("");
    return <SearchField label="Search plants" placeholder="Name or kind" value={q} onChange={setQ} />;
  }
  show(<Harness />);
  const field = screen.getByRole("searchbox", { name: "Search plants" });
  expect(screen.queryByRole("button")).toBeNull();
  await userEvent.type(field, "basil");
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(field).toHaveValue("");
  expect(field).toHaveFocus();
});

it("SettingRow shows its name, its line and its control", () => {
  show(
    <SettingRow name="Timelapse" text="Keeps a picture an hour" wide={<span>every 60 min</span>}>
      <Switch label="Timelapse" on={false} onChange={() => {}} />
    </SettingRow>,
  );
  expect(screen.getByText("Keeps a picture an hour")).toBeInTheDocument();
  expect(screen.getByText("every 60 min")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Timelapse" })).toBeInTheDocument();
});

describe("Confirm", () => {
  const props = { title: "Remove Kitchen?", text: "Its notes go too", ok: "Remove", onOk: vi.fn(), onClose: vi.fn() };

  it("asks, with the red button first and a way out", async () => {
    show(<Confirm {...props} />);
    const dialog = screen.getByRole("dialog", { name: "Remove Kitchen?" });
    expect(dialog).toHaveTextContent("Its notes go too");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(props.onOk).toHaveBeenCalledOnce();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("blocked shows why, and the red button is off", () => {
    show(<Confirm {...props} blocked="Move its 2 plants first" />);
    const ok = screen.getByRole("button", { name: "Remove" });
    expect(ok).toBeDisabled();
    expect(ok).toHaveAccessibleDescription("Move its 2 plants first");
    expect(screen.getByText("Move its 2 plants first")).toBeVisible();
  });

  it("can't be tapped twice while it works", () => {
    show(<Confirm {...props} busy />);
    expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
  });
});
