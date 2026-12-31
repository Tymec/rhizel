import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useDeleteGuide, useGuide } from "../api/guideQueries";
import { useSingleFlight } from "../api/singleFlight";
import { LazyGuideDoc } from "../components/guides/LazyGuideDoc";
import { changedLine, forLine } from "../components/guides/words";
import { TopBar } from "../components/kit";
import { Button } from "../components/parts/Button";
import { Confirm } from "../components/parts/Confirm";
import { State } from "../components/parts/State";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { useOnline } from "../offline/online";
import { strings } from "../strings";

const S = strings.guides;

export function Guide() {
  const { id = "" } = useParams();
  const guide = useGuide(id);
  const remove = useSingleFlight(useDeleteGuide(id));
  const [asking, setAsking] = useState(false);
  const online = useOnline();
  const navigate = useNavigate();
  const back = (useLocation().state as { back?: { to: string; label: string } } | null)?.back;
  const g = guide.data;
  if (!g) return guide.error ? <p className="page muted">{loadErrorText(guide.error)}</p> : <Skeleton kind="page" />;
  const edit = <Button to={`/guides/${id}/edit`}>{S.edit}</Button>;
  return (
    <section className="page page-narrow stack">
      <TopBar backTo={back?.to ?? "/guides"} backLabel={back?.label ?? S.title} title={g.title} menu={edit} />
      <article className="guide-page">
        <h1>{g.title}</h1>
        <p className="muted small guide-by">
          {g.covers.name === null ? changedLine(g) : `${forLine(g.covers)} · ${changedLine(g)}`}
        </p>
        {g.covers.name === null && (
          <State kind="warn" title={S.goneNote} action={<Button to={`/guides/${id}/edit`}>{S.point}</Button>} />
        )}
        <LazyGuideDoc body={g.body} photos={g.photos} name={g.title} />
      </article>
      <Button onClick={() => setAsking(true)}>{S.remove}</Button>
      {asking && (
        <Confirm
          title={S.removeTitle(g.title)}
          text={S.removeText}
          ok={strings.actions.remove}
          busy={remove.isPending}
          blocked={online ? undefined : strings.offline.needsConnection}
          error={remove.error ? errorText(remove.error) : undefined}
          onOk={() => remove.mutate(undefined, { onSuccess: () => void navigate("/guides", { replace: true }) })}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}
