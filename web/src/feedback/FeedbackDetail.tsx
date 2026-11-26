import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { useDeleteFeedback, useFeedback, usePatchFeedback } from "../api/feedbackQueries";
import { agoText } from "../components/nodes/nodeWords";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { SectionPage } from "../pages/Settings";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { CategoryPill } from "./FeedbackPieces";
import { FixSheet } from "./FixSheet";
import "./feedback.css";

const F = strings.feedback;
const DEV = "/settings/developer";

/** /settings/developer/feedback/:id on the phone; wide screens show the item beside the list instead. */
export function FeedbackDetailPage() {
  const { id = "" } = useParams();
  const wide = useWide();
  if (wide) return <Navigate to={`${DEV}?item=${id}`} replace />;
  return (
    <SectionPage title={F.title} backTo={DEV} backLabel={F.back}>
      <FeedbackDetail id={id} />
    </SectionPage>
  );
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false });

export function FeedbackDetail({ id }: { id: string }) {
  const wide = useWide();
  const q = useFeedback(id);
  const patch = usePatchFeedback();
  const del = useDeleteFeedback();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [fixing, setFixing] = useState(false);
  const [asking, setAsking] = useState(false);
  if (q.isPending) return <Skeleton kind="rows" rows={3} />;
  if (q.isError) return <p role="alert">{errorText(q.error)}</p>;
  const f = q.data;
  const c = f.context;
  const fixed = f.status === "fixed";
  const fail = (err: unknown) => toast.show(errorText(err));
  const reopen = () => patch.mutate({ id, status: "open" }, { onError: fail });
  const remove = () =>
    del.mutate(id, {
      onSuccess: () => {
        navigate(DEV, { replace: true });
        qc.removeQueries({ queryKey: ["feedback", "item", id] });
      },
      onError: fail,
    });
  return (
    <div className={wide ? "fb-detail fb-detail-wide" : "fb-detail"}>
      <div className="fb-detail-top">
        {f.image_url ? (
          <a href={f.image_url} target="_blank" rel="noreferrer" aria-label={F.openImage} className="fb-shot">
            <img src={wide ? f.image_url : (f.thumb_url ?? f.image_url)} alt="" />
          </a>
        ) : (
          <div className="fb-shot fb-shot-blank" />
        )}
        <div className="fb-detail-main">
          <div className="fb-pills">
            <CategoryPill category={f.category} />
            <span className={fixed ? "badge badge-ok" : "badge badge-plain"}>{fixed ? F.fixed : F.open}</span>
          </div>
          <p className="fb-note-text">{f.note}</p>
          <p className="muted small">
            {agoText(f.created_at)}
            {fixed && f.fixed_at && ` · ${F.fixedAgo(agoText(f.fixed_at))}`}
          </p>
        </div>
      </div>
      {fixed && f.fixed_note && <p className="fb-fixed-note">{f.fixed_note}</p>}
      <details className="kit-card kit-card-pad fb-details">
        <summary>{F.details}</summary>
        <dl>
          <dt>{F.screen}</dt>
          <dd>{c.route}</dd>
          <dt>{F.version}</dt>
          <dd>{c.app_version}</dd>
          <dt>{F.size}</dt>
          <dd>{`${c.viewport.w} × ${c.viewport.h} @ ${c.dpr}×`}</dd>
          <dt>{F.theme}</dt>
          <dd>{`${c.theme.resolved} (${c.theme.appearance})`}</dd>
          <dt>{F.browser}</dt>
          <dd>{c.user_agent}</dd>
          <dt>{F.errors}</dt>
          <dd>
            {c.console.length === 0 ? (
              F.noErrors
            ) : (
              <>
                {c.console.length}
                {c.console.map((e, i) => (
                  <pre key={`${e.at}-${i}`}>{`${clock(e.at)} ${e.level} ${e.message}`}</pre>
                ))}
              </>
            )}
          </dd>
        </dl>
      </details>
      <div className="fb-actions">
        {fixed ? (
          <button type="button" className="button-soft" disabled={patch.isPending} onClick={reopen}>
            {F.reopen}
          </button>
        ) : (
          <button type="button" className="button-main" onClick={() => setFixing(true)}>
            {F.markFixed}
          </button>
        )}
        <button type="button" className="fb-delete" onClick={() => setAsking(true)}>
          {F.delete}
        </button>
      </div>
      {fixing && <FixSheet id={id} onClose={() => setFixing(false)} />}
      {asking && (
        <Sheet open title={F.deleteAsk} onClose={() => setAsking(false)}>
          <button type="button" className="button-danger" disabled={del.isPending} onClick={remove}>
            {F.delete}
          </button>
        </Sheet>
      )}
    </div>
  );
}
