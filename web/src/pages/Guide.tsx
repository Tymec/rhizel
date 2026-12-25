import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useDeleteGuide, useGuide } from "../api/guideQueries";
import { useSingleFlight } from "../api/singleFlight";
import { AskDelete } from "../components/cameras/AskDelete";
import { LazyGuideDoc } from "../components/guides/LazyGuideDoc";
import { changedLine, coversLabel } from "../components/guides/words";
import { TopBar } from "../components/kit";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";

const S = strings.guides;

export function Guide() {
  const { id = "" } = useParams();
  const guide = useGuide(id);
  const remove = useSingleFlight(useDeleteGuide(id));
  const [asking, setAsking] = useState(false);
  const navigate = useNavigate();
  const back = (useLocation().state as { back?: { to: string; label: string } } | null)?.back;
  const g = guide.data;
  if (!g) return guide.error ? <p className="page muted">{loadErrorText(guide.error)}</p> : <Skeleton kind="page" />;
  const edit = (
    <Link to={`/guides/${id}/edit`} className="button-outline">
      {S.edit}
    </Link>
  );
  return (
    <section className="page page-narrow stack">
      <TopBar backTo={back?.to ?? "/guides"} backLabel={back?.label ?? S.title} title={g.title} menu={edit} />
      <article className="guide-page">
        <h1>{g.title}</h1>
        <p className="muted small guide-by">
          {g.covers.name === null ? changedLine(g) : `${S.forLine(coversLabel(g.covers))} · ${changedLine(g)}`}
        </p>
        {g.covers.name === null && (
          <div className="notice-warn stack-tight">
            <span className="small">{S.goneNote}</span>
            <Link to={`/guides/${id}/edit`} className="button-soft as-link">
              {S.point}
            </Link>
          </div>
        )}
        <LazyGuideDoc body={g.body} photos={g.photos} name={g.title} />
      </article>
      {asking ? (
        <AskDelete
          title={S.deleteTitle(g.title)}
          after={S.noUndo}
          busy={remove.isPending}
          onCancel={() => setAsking(false)}
          onDelete={() => remove.mutate(undefined, { onSuccess: () => void navigate("/guides", { replace: true }) })}
        >
          {S.deleteText}
        </AskDelete>
      ) : (
        <button type="button" className="link-button guide-delete" onClick={() => setAsking(true)}>
          {S.delete}
        </button>
      )}
      {remove.error && (
        <p className="form-error" role="alert">
          {errorText(remove.error)}
        </p>
      )}
    </section>
  );
}
