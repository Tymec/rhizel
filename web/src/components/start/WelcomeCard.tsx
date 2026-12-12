import type { CareKind, WelcomeView } from "@rhizel/shared";
import { Link } from "react-router";
import { useCareStatus } from "../../api/careQueries";
import { useLocations } from "../../api/queries";
import { useHideWelcome } from "../../api/startQueries";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { useCareLogger } from "../care/CareTiles";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { errorText } from "../SaveForm";
import { useToast } from "../Toast";

const S = strings.welcome;
const WATER_KINDS: CareKind[] = ["water", "change_water", "top_up"];

/** "Basil pot · Kitchen" is just "Kitchen" for a pot that is only named after its plant (the one Add plant makes). */
function placeOf(name: string, where: string | null): string | null {
  const cut = where?.lastIndexOf(" · ") ?? -1;
  if (!where || cut < 0 || !where.toLowerCase().startsWith(name.toLowerCase())) return where;
  return where.slice(cut + 3);
}

type Scope = NonNullable<NonNullable<WelcomeView["first_plant"]>["scope"]>;

/** The one-tap button of step 2: the first water-like kind the first plant's pot is reminded about. */
function LogOnce({ scope, name }: { scope: Scope; name: string }) {
  const status = useCareStatus(scope);
  const { log, sheet } = useCareLogger();
  const kinds = (status.data ?? []).flatMap((s) => s.kinds);
  const kind = WATER_KINDS.find((k) => kinds.some((c) => c.kind === k && c.state !== "none")) ?? "water";
  const label = strings.plantFocus.doneLabel[kind] ?? strings.plantFocus.doneFallback;
  return (
    <>
      <button type="button" className="button-soft" onClick={() => log({ scope, place: name, kind })}>
        {kind === "water" ? S.watered : label}
      </button>
      {sheet}
    </>
  );
}

function Step({
  n,
  done,
  dim,
  title,
  sub,
  action,
}: {
  n: number;
  done: boolean;
  dim: boolean;
  title: string;
  sub: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={`start-step${dim ? " start-step-dim" : ""}`}>
      <span className={`start-num${done ? " start-num-done" : ""}`}>{done ? <Icon name="check" size={16} /> : n}</span>
      <span className="start-step-text">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      {action}
    </div>
  );
}

/** Today's guide for a new install: three steps and three side doors. Gone for good once done or hidden. */
export function WelcomeCard({ welcome, onAddPlant }: { welcome: WelcomeView; onAddPlant: () => void }) {
  const wide = useWide();
  const hide = useHideWelcome();
  const toast = useToast();
  const online = useOnline();
  const locations = useLocations();
  const plant = welcome.first_plant;
  const current = !plant ? 1 : !welcome.care_logged ? 2 : 3;
  const waterTo = (locations.data?.length ?? 0) > 0 ? "/systems/new" : "/places";
  const doors = [
    { to: "/plants/import", label: S.sideDoors.many },
    { to: waterTo, label: S.sideDoors.water },
    // A backup can only be brought back to an empty install: with a plant in, the door would lead nowhere.
    ...(plant ? [] : [{ to: "/settings/data", label: S.sideDoors.backup }]),
  ];
  return (
    <section className="stack start-guide" aria-label={S.title}>
      <Card className="start-steps">
        <Step
          n={1}
          done={!!plant}
          dim={false}
          title={S.steps.plant.title}
          sub={plant ? S.plantDone(plant.name, placeOf(plant.name, plant.where)) : S.steps.plant.sub}
          action={
            current === 1 && (
              <button type="button" className={wide ? "button-primary" : "button-main"} onClick={onAddPlant}>
                {S.addPlant}
              </button>
            )
          }
        />
        <Step
          n={2}
          done={welcome.care_logged}
          dim={current < 2}
          title={S.steps.care.title}
          sub={
            welcome.care_logged ? S.steps.care.done : plant && current === 2 ? S.careAsk(plant.name) : S.steps.care.sub
          }
          action={current === 2 && plant?.scope && <LogOnce scope={plant.scope} name={plant.name} />}
        />
        <Step
          n={3}
          done={welcome.reminders_on}
          dim={current < 3}
          title={S.steps.reminders.title}
          sub={wide ? S.remindersPc : S.steps.reminders.sub}
          action={
            current === 3 && (
              <Link to="/settings/notifications" className="button-soft">
                {S.turnOn}
              </Link>
            )
          }
        />
      </Card>
      {wide ? (
        <div className="start-doors">
          {doors.map((d) => (
            <Link key={d.to + d.label} to={d.to} className="button-outline">
              {d.label}
            </Link>
          ))}
        </div>
      ) : (
        <Card>
          {doors.map((d) => (
            <Row key={d.to + d.label} to={d.to} title={d.label} chevron />
          ))}
        </Card>
      )}
      <button
        type="button"
        className="link-button start-hide"
        // An edit needs a connection (it is not queued): offline the button waits.
        disabled={!online || hide.isPending}
        onClick={() => hide.mutate(undefined, { onError: (err) => toast.show(errorText(err)) })}
      >
        {S.hide}
      </button>
    </section>
  );
}
