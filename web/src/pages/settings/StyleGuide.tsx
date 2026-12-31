import { PLANT_ICONS, type PlantIconName } from "@rhizel/shared";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { DateField } from "../../components/DateField";
import { NumberField, SelectField, TextField } from "../../components/fields";
import { ICON_NAMES, Icon, PlantGlyph } from "../../components/icons";
import { Badge, Card, EmptyBox, Row, Segmented } from "../../components/kit";
import { Button } from "../../components/parts/Button";
import { Confirm } from "../../components/parts/Confirm";
import { Options } from "../../components/parts/Options";
import { PhotoTile } from "../../components/parts/Photo";
import { SearchField } from "../../components/parts/Search";
import { CardFoot, Section } from "../../components/parts/Section";
import { SettingRow } from "../../components/parts/SettingRow";
import { State } from "../../components/parts/State";
import { Tiles } from "../../components/parts/Tiles";
import { WritingBox } from "../../components/parts/Writing";
import { Sheet } from "../../components/Sheet";
import { Stepper } from "../../components/Stepper";
import { Switch } from "../../components/Switch";
import { TimeField } from "../../components/TimeField";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { ICON_MEANINGS } from "../../strings/iconMeanings";

const G = strings.styleGuide;
const E = G.demo;
type Tab = keyof typeof G.tabs;

/** What the app uses right now for a name on the scale: "44px", "#0f1210". */
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
const px = (name: string) => Number.parseFloat(token(name)) || 0;

/** A colour as the browser reports it, "rgb(1, 2, 3)" or "color(srgb 0.1 0.2 0.3)", as #rrggbb. */
export function toHex(colour: string): string {
  const mixed = colour.startsWith("color(");
  const parts = (colour.match(/[\d.]+(?:e-?\d+)?/g) ?? []).slice(0, 3).map(Number);
  if (colour.startsWith("#") || parts.length < 3) return colour;
  return `#${parts
    .map((n) =>
      Math.round(mixed ? n * 255 : n)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Settings › Developer › Style guide: every value, part, icon and word the app is built from. */
export function StyleGuide() {
  const [tab, setTab] = useState<Tab>("basics");
  return (
    <>
      <Segmented
        label={G.title}
        value={tab}
        onChange={setTab}
        options={(Object.keys(G.tabs) as Tab[]).map((value) => ({ value, label: G.tabs[value] }))}
      />
      <div className="guide">
        {tab === "basics" ? <Basics /> : tab === "parts" ? <Parts /> : tab === "icons" ? <Icons /> : <Words />}
      </div>
    </>
  );
}

function Rule({ of, children }: { of: { title: string; rule: string }; children: ReactNode }) {
  return (
    <Section title={of.title}>
      <p className="muted guide-rule">{of.rule}</p>
      {children}
    </Section>
  );
}

const Value = ({ children }: { children: ReactNode }) => <span className="guide-value">{children}</span>;

function Colour({ name, title, text }: { name: string; title: string; text: string }) {
  const swatch = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState("");
  useLayoutEffect(() => {
    const plain = token(name);
    // A mixed colour has no plain value of its own: ask what the swatch became.
    setValue(plain.startsWith("#") ? plain : toHex(getComputedStyle(swatch.current!).backgroundColor));
  }, [name]);
  return (
    <SettingRow
      lead={<span ref={swatch} className="guide-colour" style={{ background: `var(--${name})` }} />}
      name={title}
      text={text}
    >
      <Value>{value}</Value>
    </SettingRow>
  );
}

function Basics() {
  return (
    <>
      <Rule of={G.colours}>
        <Card>
          {G.colours.list.map(([name, title, text]) => (
            <Colour key={name} name={name} title={title} text={text} />
          ))}
        </Card>
      </Rule>
      <Rule of={G.text}>
        <Card>
          {G.text.list.map(([name, weight, title]) => (
            <SettingRow
              key={name}
              name={
                <span className="guide-text" style={{ fontSize: `var(--${name})`, fontWeight: weight }}>
                  {title}
                </span>
              }
            >
              <Value>{G.pxWeight(px(name), weight)}</Value>
            </SettingRow>
          ))}
        </Card>
      </Rule>
      <Rule of={G.space}>
        <Card>
          {G.space.list.map(([name, title]) => (
            <SettingRow
              key={name}
              lead={
                <span className="guide-space">
                  <i style={{ width: `var(--${name})` }} />
                </span>
              }
              name={title}
            >
              <Value>{G.px(px(name))}</Value>
            </SettingRow>
          ))}
        </Card>
      </Rule>
      <Rule of={G.corners}>
        <Card>
          {G.corners.list.map(([name, title]) => (
            <SettingRow
              key={name}
              lead={<span className="guide-corner" style={{ borderRadius: `var(--${name})` }} />}
              name={title}
            >
              <Value>{name === "r-round" ? G.corners.round : G.px(px(name))}</Value>
            </SettingRow>
          ))}
        </Card>
      </Rule>
      <Rule of={G.heights}>
        <Card>
          {G.heights.list.map(([name, title]) => (
            <SettingRow key={name} name={title}>
              <Value>{G.px(px(name))}</Value>
            </SettingRow>
          ))}
        </Card>
      </Rule>
    </>
  );
}

/** The real parts, with made-up things in them. A new part gets its place here. */
function Parts() {
  const toast = useToast();
  const tapped = () => toast.show(E.tapped);
  const [on, setOn] = useState(true);
  const [daily, setDaily] = useState(true);
  const [time, setTime] = useState("08:00");
  const [theme, setTheme] = useState<"system" | "light" | "dark">("light");
  const [plant, setPlant] = useState<PlantIconName>("foliage");
  const [when, setWhen] = useState<"few" | "week">("few");
  const [room, setRoom] = useState(E.room);
  const [days, setDays] = useState(3);
  const [amount, setAmount] = useState("400");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv"));
  const [name, setName] = useState(E.monstera);
  const [text, setText] = useState<string>(E.textValue);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"fields" | "menu" | "ending" | null>(null);
  const close = () => setDialog(null);
  const P = G.parts;
  return (
    <>
      <Rule of={P.heading}>
        <Section title={E.room} meta={E.count}>
          <Card>
            <Row
              lead={<PlantGlyph name="foliage" />}
              title={E.monstera}
              sub={E.monsteraKind}
              chevron
              onClick={tapped}
            />
            <Row lead={<PlantGlyph name="cactus" />} title={E.snake} chevron onClick={tapped} />
            <CardFoot label={E.showOlder} onClick={tapped} />
          </Card>
        </Section>
      </Rule>
      <Rule of={P.row}>
        <Card>
          <Row lead={<Icon name="settings" size={20} />} title={E.look} sub={E.lookSub} chevron onClick={tapped} />
          <Row lead={<Icon name="more" size={20} />} title={E.extras} side={E.extrasSide} chevron onClick={tapped} />
        </Card>
      </Rule>
      <Rule of={P.toggle}>
        <Card>
          <SettingRow name={E.quiet} text={E.quietSub}>
            <Switch label={E.quiet} on={on} onChange={setOn} />
          </SettingRow>
          <SettingRow
            name={E.daily}
            text={E.dailySub}
            wide={daily && <TimeField label={E.daily} value={time} onSave={setTime} />}
          >
            <Switch label={E.daily} on={daily} onChange={setDaily} />
          </SettingRow>
        </Card>
      </Rule>
      <Rule of={P.choose}>
        <Segmented
          label={E.theme}
          value={theme}
          onChange={setTheme}
          options={[
            { value: "system", label: E.system },
            { value: "light", label: E.light },
            { value: "dark", label: E.dark },
          ]}
        />
        <Tiles
          label={E.picture}
          value={plant}
          onChange={setPlant}
          columns={3}
          options={(["foliage", "herb", "cactus"] as const).map((value) => ({
            value,
            label: strings.species.icons[value],
            picture: <PlantGlyph name={value} />,
          }))}
        />
        <Options
          label={E.when}
          value={when}
          onChange={setWhen}
          options={[
            { value: "few", label: E.few },
            { value: "week", label: E.week, text: E.weekText },
          ]}
        />
        <SelectField label={E.roomField} value={room} onChange={setRoom}>
          <option>{E.room}</option>
          <option>{E.bedroom}</option>
        </SelectField>
      </Rule>
      <Rule of={P.type}>
        <Stepper
          id="guide-days"
          label={E.days}
          value={days}
          onChange={setDays}
          step={1}
          min={1}
          max={30}
          unit={E.daysUnit}
        />
        <NumberField label={E.amount} value={amount} onChange={setAmount} unit="ml" />
        <DateField label={E.date} value={date} onChange={setDate} />
        <TextField label={E.name} value={name} onChange={setName} />
        <WritingBox
          label={E.text}
          toolsLabel={strings.guides.tools}
          tools={[
            { label: strings.guides.heading, face: "H", onClick: tapped },
            { label: strings.guides.bold, face: "B", onClick: tapped },
            { label: strings.guides.list, face: <Icon name="list" size={20} />, onClick: tapped },
          ]}
          value={text}
          onChange={setText}
        />
      </Rule>
      <Rule of={P.buttons}>
        <div className="actions">
          <Button look="main" onClick={tapped}>
            {strings.actions.save}
          </Button>
          <Button onClick={tapped}>{strings.actions.cancel}</Button>
          <Button icon="plus" onClick={tapped}>
            {E.addPlant}
          </Button>
          <Button look="main" disabled>
            {E.next}
          </Button>
          <Button look="link" onClick={tapped}>
            {E.undo}
          </Button>
        </div>
      </Rule>
      <Rule of={P.states}>
        <State kind="ok" title={E.ok[0]!} text={E.ok[1]} />
        <State
          kind="todo"
          icon="water"
          title={E.todo[0]!}
          text={E.todo[1]}
          action={
            <Button look="main" icon="check" onClick={tapped}>
              {E.watered}
            </Button>
          }
        />
        <State kind="wait" title={E.wait[0]!} text={E.wait[1]} action={<Button onClick={tapped}>{E.back}</Button>} />
        <State kind="warn" icon="reading" title={E.warn[0]!} text={E.warn[1]} />
        <State kind="danger" title={E.danger[0]!} text={E.danger[1]} />
        <div className="guide-badges">
          {(["warn", "ok", "plain", "danger"] as const).map((tone, i) => (
            <Badge key={tone} tone={tone}>
              {E.badges[i]}
            </Badge>
          ))}
        </div>
      </Rule>
      <Rule of={P.photos}>
        <div className="gallery-grid">
          <PhotoTile src="/icons/icon-512.png" label={E.photo} onClick={tapped} />
          <PhotoTile src="/icons/icon-512.png" label={E.photo} onClick={tapped} />
        </div>
      </Rule>
      <Rule of={P.search}>
        <SearchField label={E.search} placeholder={E.search} value={query} onChange={setQuery} />
      </Rule>
      <Rule of={P.empty}>
        <EmptyBox icon="plants" text={E.empty} link={E.addPlant} onAdd={tapped} />
      </Rule>
      <Rule of={P.dialogs}>
        <div className="actions">
          <Button onClick={() => setDialog("fields")}>{P.dialogs.fields}</Button>
          <Button onClick={() => setDialog("menu")}>{P.dialogs.menu}</Button>
          <Button onClick={() => setDialog("ending")}>{P.dialogs.ending}</Button>
        </div>
      </Rule>
      <Sheet
        open={dialog === "fields"}
        title={E.monstera}
        onClose={close}
        footer={
          <>
            <Button look="main" onClick={close}>
              {strings.actions.save}
            </Button>
            <Button onClick={close}>{strings.actions.cancel}</Button>
          </>
        }
      >
        <TextField label={E.name} value={name} onChange={setName} />
      </Sheet>
      <Sheet open={dialog === "menu"} title={E.monstera} onClose={close}>
        <Card>
          <Row lead={<Icon name="move" size={20} />} title={ICON_MEANINGS.move} chevron onClick={close} />
          <Row lead={<Icon name="repot" size={20} />} title={ICON_MEANINGS.repot} chevron onClick={close} />
        </Card>
      </Sheet>
      {dialog === "ending" && (
        <Confirm title={E.endTitle} text={E.endText} ok={E.endPlant} onOk={close} onClose={close} />
      )}
    </>
  );
}

function Icons() {
  return (
    <>
      <Rule of={G.icons}>
        <Card pad>
          <ul className="guide-icons">
            {ICON_NAMES.map((n) => (
              <li key={n}>
                <Icon name={n} size={24} />
                <span>{ICON_MEANINGS[n]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </Rule>
      <Rule of={{ title: G.icons.plants, rule: G.icons.plantsRule }}>
        <Card pad>
          <ul className="guide-icons">
            {PLANT_ICONS.map((n) => (
              <li key={n}>
                <PlantGlyph name={n} />
                <span>{strings.species.icons[n]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </Rule>
    </>
  );
}

function Words() {
  return [G.words, G.amounts, G.sentences].map((group) => (
    <Rule key={group.title} of={group}>
      <Card>
        {group.list.map(([word, text]) => (
          <SettingRow key={word} name={word} text={text} />
        ))}
      </Card>
    </Rule>
  ));
}
