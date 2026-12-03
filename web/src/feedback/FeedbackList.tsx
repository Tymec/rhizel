import type { Feedback, FeedbackStatus } from "@rhizel/shared";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useFeedbackList } from "../api/feedbackQueries";
import { Icon } from "../components/icons";
import { EmptyBox } from "../components/kit";
import { agoText } from "../components/nodes/nodeWords";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { SectionPage } from "../pages/Settings";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { FeedbackDetail } from "./FeedbackDetail";
import { CategoryPill, routeLabel } from "./FeedbackPieces";
import { needsShakePermission, openFeedback, requestShakePermission } from "./useShake";
import "./feedback.css";

const F = strings.feedback;

/** Settings › Developer summary row opening the dedicated Feedback page. */
export function FeedbackSummaryCard() {
  const q = useFeedbackList();
  const all = q.data ?? [];
  const open = all.filter((f) => f.status === "open").length;
  const fixed = all.filter((f) => f.status === "fixed").length;
  return (
    <div className="kit-card">
      <Link to="/settings/developer/feedback" className="kit-row">
        <span className="kit-row-main">
          <span className="kit-row-title">{F.section}</span>
          {q.data && <span className="kit-row-sub">{F.summary(open, fixed)}</span>}
        </span>
        <Icon name="forward" size={18} />
      </Link>
    </div>
  );
}

/** Settings › Developer › Feedback: Open / Fixed switch, the list and (wide) the selected item beside it. */
export function FeedbackPage() {
  const wide = useWide();
  const toast = useToast();
  const q = useFeedbackList();
  const [params, setParams] = useSearchParams();
  const [shakeReady, setShakeReady] = useState(false);
  const all = q.data ?? [];
  const wanted = params.get("item");
  // The tab lives in the URL; a bare ?item= opens on that item's own tab.
  const asked = params.get("tab");
  const tab: FeedbackStatus =
    asked === "fixed" || asked === "open" ? asked : (all.find((f) => f.id === wanted)?.status ?? "open");
  // Deleted here, until the list refetches without them.
  const [deleted, setDeleted] = useState<string[]>([]);
  const count = (s: FeedbackStatus) => all.filter((f) => f.status === s && !deleted.includes(f.id)).length;
  const shown = all.filter((f) => f.status === tab && !deleted.includes(f.id));
  const selected = wide ? (shown.find((f) => f.id === wanted) ?? shown[0]) : undefined;
  const pick = (s: FeedbackStatus) => {
    setParams({ tab: s }, { replace: true });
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
  const sendButton = (
    <button type="button" className="link-button settings-add" onClick={() => openFeedback()}>
      {F.button}
    </button>
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevTab = useRef(tab);
  const [scroll, setScroll] = useState({ up: false, down: false });
  const syncScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      setScroll((prev) => (prev.up || prev.down ? { up: false, down: false } : prev));
      return;
    }
    const up = el.scrollTop > 1;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setScroll((prev) => (prev.up === up && prev.down === down ? prev : { up, down }));
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!wide || q.isPending || q.isError || shown.length === 0 || !el) {
      prevTab.current = tab;
      setScroll((prev) => (prev.up || prev.down ? { up: false, down: false } : prev));
      return;
    }
    if (prevTab.current !== tab) {
      prevTab.current = tab;
      el.scrollTop = 0;
    }
    syncScroll();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncScroll, shown.length, tab, wide, q.isPending, q.isError]);
  const rows = shown.map((f) => <Row key={f.id} f={f} wide={wide} tab={tab} selected={selected?.id === f.id} />);
  const body = q.isPending ? (
    <Skeleton kind="rows" rows={2} />
  ) : q.isError ? (
    <p className="form-error" role="alert">
      {loadErrorText(q.error)}
    </p>
  ) : shown.length === 0 ? (
    <EmptyBox icon="check" text={tab === "open" ? F.noneOpen : F.noneFixed} />
  ) : (
    <div className="kit-card">{rows}</div>
  );
  return (
    <SectionPage
      title={F.title}
      backTo="/settings/developer"
      backLabel={F.back}
      showHeadingOnWide
      actions={wide ? switcher : sendButton}
    >
      {!wide && (
        <>
          <div className="fb-shake-row">
            <p className="muted small">{F.shakeHint}</p>
            {needsShakePermission() && !shakeReady && (
              <button
                type="button"
                className="link-button"
                onClick={async () => {
                  if (await requestShakePermission()) {
                    setShakeReady(true);
                    toast.show(F.shakeEnabled);
                  }
                }}
              >
                {F.enableShake}
              </button>
            )}
          </div>
          {switcher}
        </>
      )}
      {wide && !q.isPending && !q.isError && shown.length > 0 ? (
        <div className="fb-split">
          <div
            className="fb-split-list kit-card"
            data-scroll-up={scroll.up ? "true" : undefined}
            data-scroll-down={scroll.down ? "true" : undefined}
          >
            <div className="fb-split-scroll" ref={scrollRef} onScroll={syncScroll}>
              {rows}
            </div>
            {scroll.down && (
              <span className="fb-scroll-cue" aria-hidden="true">
                <Icon name="down" size={14} />
              </span>
            )}
          </div>
          {selected && (
            <section aria-label={F.title} className="fb-split-detail">
              <FeedbackDetail
                key={selected.id}
                id={selected.id}
                onDeleted={(id) => {
                  setDeleted((d) => [...d, id]);
                  setParams({ tab }, { replace: true });
                }}
              />
            </section>
          )}
        </div>
      ) : (
        body
      )}
    </SectionPage>
  );
}

function Row({ f, wide, tab, selected }: { f: Feedback; wide: boolean; tab: FeedbackStatus; selected: boolean }) {
  const first = f.note.split("\n")[0];
  const age = f.status === "fixed" && f.fixed_at ? F.fixedAgo(agoText(f.fixed_at)) : agoText(f.created_at);
  return (
    <Link
      to={wide ? `?${new URLSearchParams({ tab, item: f.id })}` : `/settings/developer/feedback/${f.id}?tab=${tab}`}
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
        <span className="kit-row-sub fb-row-sub">
          <span className="ellipsis">{routeLabel(f)}</span>
          <span className="fb-row-age">{`· ${age}`}</span>
        </span>
      </span>
    </Link>
  );
}
