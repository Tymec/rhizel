import { useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { useDeleteFeedback, useFeedback, usePatchFeedback } from "../api/feedbackQueries";
import { Icon } from "../components/icons";
import { agoText } from "../components/nodes/nodeWords";
import { errorText, loadErrorText } from "../components/SaveForm";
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
const LIST = "/settings/developer/feedback";

/** /settings/developer/feedback/:id on the phone; wide screens show the item beside the list instead. */
export function FeedbackDetailPage() {
  const { id = "" } = useParams();
  const wide = useWide();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const tab = params.get("tab") === "fixed" ? "fixed" : params.get("tab") === "open" ? "open" : null;
  const list = tab ? `${LIST}?tab=${tab}` : LIST;
  if (wide) return <Navigate to={`${LIST}?${tab ? `tab=${tab}&` : ""}item=${id}`} replace />;
  return (
    <SectionPage title={F.title} backTo={list} backLabel={F.title}>
      <FeedbackDetail id={id} onDeleted={() => navigate(list, { replace: true })} />
    </SectionPage>
  );
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false });

export function FeedbackDetail({ id, onDeleted }: { id: string; onDeleted: (id: string) => void }) {
  const wide = useWide();
  const [gone, setGone] = useState(false);
  // Once deleted, the item is never fetched again (it would 404 while its page is still on screen).
  const q = useFeedback(id, !gone);
  const patch = usePatchFeedback();
  const del = useDeleteFeedback();
  const toast = useToast();
  const [fixing, setFixing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [zoom, setZoom] = useState(false);
  if (gone) return null;
  if (q.isPending) return <Skeleton kind="rows" rows={3} />;
  if (q.isError)
    return (
      <p className="form-error" role="alert">
        {loadErrorText(q.error)}
      </p>
    );
  const f = q.data;
  const c = f.context;
  const fixed = f.status === "fixed";
  const fail = (err: unknown) => toast.show(errorText(err));
  const reopen = () => patch.mutate({ id, status: "open" }, { onError: fail });
  const remove = () =>
    del.mutate(id, {
      onSuccess: () => {
        setGone(true);
        onDeleted(id);
      },
      onError: fail,
    });
  return (
    <div className={wide ? "fb-detail fb-detail-wide" : "fb-detail"}>
      <div className="fb-detail-top">
        {f.image_url ? (
          <button type="button" aria-label={F.zoomImage} className="fb-shot" onClick={() => setZoom(true)}>
            <img src={wide ? f.image_url : (f.thumb_url ?? f.image_url)} alt="" />
          </button>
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
          {c.capture_error && (
            <>
              <dt>{F.picture}</dt>
              <dd>{c.capture_error}</dd>
            </>
          )}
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
      {zoom && f.image_url && (
        <Sheet
          open
          size="wide"
          title={F.title}
          onClose={() => setZoom(false)}
          closeLabel={strings.actions.close}
          lead={
            <a
              href={f.image_url}
              target="_blank"
              rel="noreferrer"
              className="icon-button"
              aria-label={F.openImage}
              title={F.openImage}
            >
              <Icon name="external" size={18} />
            </a>
          }
        >
          <img className="fb-zoom" src={f.image_url} alt="" />
        </Sheet>
      )}
      {fixing && <FixSheet id={id} onClose={() => setFixing(false)} />}
      {asking && (
        <Sheet
          open
          title={F.deleteAsk}
          onClose={() => setAsking(false)}
          footer={
            <button type="button" className="button-danger" disabled={del.isPending} onClick={remove}>
              {F.delete}
            </button>
          }
        >
          <p className="muted">{f.note}</p>
        </Sheet>
      )}
    </div>
  );
}
