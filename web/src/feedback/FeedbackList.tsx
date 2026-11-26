import type { Feedback, FeedbackStatus } from "@rhizel/shared";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useFeedbackList } from "../api/feedbackQueries";
import { agoText } from "../components/nodes/nodeWords";
import { errorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { FeedbackDetail } from "./FeedbackDetail";
import { CategoryPill, routeLabel } from "./FeedbackPieces";
import "./feedback.css";

const F = strings.feedback;

/** Settings › Developer › Feedback: Open / Fixed switch, the list and (wide) the selected item beside it. */
export function FeedbackSection() {
  const wide = useWide();
  const q = useFeedbackList();
  const [tab, setTab] = useState<FeedbackStatus>("open");
  const [params, setParams] = useSearchParams();
  const all = q.data ?? [];
  const count = (s: FeedbackStatus) => all.filter((f) => f.status === s).length;
  const shown = all.filter((f) => f.status === tab);
  const wanted = params.get("item");
  const selected = wide ? (shown.find((f) => f.id === wanted) ?? shown[0]) : undefined;
  const pick = (s: FeedbackStatus) => {
    setTab(s);
    if (params.has("item")) setParams({}, { replace: true });
  };
  const switcher = (
    <div className="fb-switch" role="group" aria-label={F.section}>
      {(["open", "fixed"] as const).map((s) => (
        <button key={s} type="button" aria-pressed={tab === s} onClick={() => pick(s)}>
          {`${F[s]} · ${count(s)}`}
        </button>
      ))}
    </div>
  );
  const body = q.isPending ? (
    <Skeleton kind="rows" rows={2} />
  ) : q.isError ? (
    <p role="alert">{errorText(q.error)}</p>
  ) : shown.length === 0 ? (
    <p className="muted">{tab === "open" ? F.noneOpen : F.noneFixed}</p>
  ) : (
    <div className="kit-card">
      {shown.map((f) => (
        <Row key={f.id} f={f} wide={wide} selected={selected?.id === f.id} />
      ))}
    </div>
  );
  return (
    <section className="stack-tight">
      <div className="fb-section-head">
        <h2 className="settings-group-title">{F.section}</h2>
        {wide && switcher}
      </div>
      {!wide && switcher}
      {wide ? (
        <div className="fb-split">
          <div className="fb-split-list">{body}</div>
          {selected && (
            <section aria-label={F.title} className="fb-split-detail">
              <FeedbackDetail key={selected.id} id={selected.id} />
            </section>
          )}
        </div>
      ) : (
        body
      )}
    </section>
  );
}

function Row({ f, wide, selected }: { f: Feedback; wide: boolean; selected: boolean }) {
  const first = f.note.split("\n")[0];
  const age = f.status === "fixed" && f.fixed_at ? F.fixedAgo(agoText(f.fixed_at)) : agoText(f.created_at);
  return (
    <Link
      to={wide ? `?item=${f.id}` : `/settings/developer/feedback/${f.id}`}
      replace={wide}
      className={selected ? "kit-row fb-row fb-row-selected" : "kit-row fb-row"}
      aria-current={selected ? "true" : undefined}
    >
      {f.thumb_url ? <img className="fb-thumb" src={f.thumb_url} alt="" /> : <span className="fb-thumb" />}
      <span className="kit-row-main">
        <span>
          <CategoryPill category={f.category} />
        </span>
        <span className="kit-row-title ellipsis">{first}</span>
        <span className="kit-row-sub ellipsis">{`${routeLabel(f)} · ${age}`}</span>
      </span>
    </Link>
  );
}
