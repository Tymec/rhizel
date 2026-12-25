import {
  GUIDE_BODY_MAX,
  GUIDE_TARGETS,
  GUIDE_TITLE_MAX,
  type GuidePatch,
  type GuideTarget,
  type GuideView,
  type Photo,
} from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiRequestError, apiFetch } from "../api/client";
import { guideKey, useGuide } from "../api/guideQueries";
import { TextField } from "../components/fields";
import { type Covers, CoversPicker, useCoversOptions } from "../components/guides/CoversPicker";
import { applyTool, type Tool, withPhoto } from "../components/guides/editing";
import { GuidePhotoSheet } from "../components/guides/GuidePhotoSheet";
import { LazyGuideDoc } from "../components/guides/LazyGuideDoc";
import { coversLabel, forLine } from "../components/guides/words";
import { Icon } from "../components/icons";
import { Card, Row, Segmented, TopBar } from "../components/kit";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { useWide } from "../useWide";

const S = strings.guides;

export function GuideEdit() {
  const { id = "" } = useParams();
  const online = useOnline();
  // The writing starts from a fresh read: a remembered copy could be older than the server's and clash on Save.
  const guide = useGuide(id, true);
  // Once the writing started it stays, whatever a later read says: the text exists only there.
  const [begun, setBegun] = useState<GuideView | null>(null);
  if (!id) return <NewGuide />;
  if (begun?.id === id) return <Editor key={id} initial={begun} />;
  if (guide.data && (!online || guide.isFetchedAfterMount || guide.error)) setBegun(guide.data);
  return guide.error && !guide.data ? (
    <p className="page muted">{loadErrorText(guide.error)}</p>
  ) : (
    <Skeleton kind="page" />
  );
}

/** A new guide, with what it covers filled in when a thing's page asked for one. */
function NewGuide() {
  const [params] = useSearchParams();
  const type = GUIDE_TARGETS.find((t) => t === params.get("type"));
  const id = params.get("id");
  if (!type || !id) return <Editor initial={null} />;
  return <NewGuideFor type={type} id={id} />;
}

function NewGuideFor({ type, id }: { type: GuideTarget; id: string }) {
  const { options, pending, error } = useCoversOptions(type);
  if (error) return <p className="page muted">{loadErrorText(error)}</p>;
  if (pending) return <Skeleton kind="page" />;
  return <Editor initial={null} covers={options.find((o) => o.type === type && o.id === id)} />;
}

type Form = { title: string; body: string; covers: Covers | null };
/** What the server has, as far as this page knows. */
type Saved = Form & { id: string; updated_at: string };

const savedFrom = (g: GuideView): Saved => ({
  id: g.id,
  updated_at: g.updated_at,
  title: g.title,
  body: g.body,
  covers: g.covers,
});
const sameThing = (a: Covers | null, b: Covers | null) => a?.type === b?.type && a?.id === b?.id;

class DeletedMeanwhile extends Error {}

/** Only what was changed here, so someone else's change to the rest survives. */
function patchOf(form: Form, saved: Saved): GuidePatch | null {
  const patch: GuidePatch = {
    ...(form.title.trim() !== saved.title && { title: form.title }),
    ...(form.body !== saved.body && { body: form.body }),
    ...(form.covers &&
      !sameThing(form.covers, saved.covers) && {
        covers: { type: form.covers.type, id: form.covers.id },
      }),
  };
  return Object.keys(patch).length ? { ...patch, expected_updated_at: saved.updated_at } : null;
}

function Editor({ initial, covers }: { initial: GuideView | null; covers?: Covers }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const online = useOnline();
  const wide = useWide();
  const [start] = useState<Form>(() =>
    initial ? savedFrom(initial) : { title: "", body: "", covers: covers ?? null },
  );
  const [form, setFormState] = useState(start);
  // Refs beside the state: a save that runs after an await must see the newest of both.
  const formRef = useRef(form);
  const saved = useRef<Saved | null>(initial ? savedFrom(initial) : null);
  const [savedId, setSavedId] = useState(initial?.id ?? null);
  const [photos, setPhotos] = useState<Photo[]>(initial?.photos ?? []);
  const [view, setView] = useState<"write" | "preview">("write");
  const [picking, setPicking] = useState<"covers" | "photo" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theirs, setTheirs] = useState<GuideView | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<[number, number] | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const setForm = (patch: Partial<Form>) => {
    formRef.current = { ...formRef.current, ...patch };
    setFormState(formRef.current);
  };
  const dirty = () => {
    const f = formRef.current;
    const was = saved.current ?? start;
    return f.title.trim() !== was.title || f.body !== was.body || !sameThing(f.covers, was.covers);
  };

  const write = async (): Promise<string> => {
    const f = formRef.current;
    let answer: GuideView;
    if (!saved.current) {
      answer = await apiFetch<GuideView>("/api/guides", {
        method: "POST",
        json: { title: f.title, body: f.body, covers: { type: f.covers!.type, id: f.covers!.id } },
      });
    } else {
      const patch = patchOf(f, saved.current);
      if (!patch) return saved.current.id;
      answer = await apiFetch<GuideView>(`/api/guides/${saved.current.id}`, { method: "PATCH", json: patch });
    }
    // Saved is what the server now holds; the form keeps whatever was typed meanwhile.
    saved.current = savedFrom(answer);
    setSavedId(answer.id);
    qc.setQueryData(guideKey(answer.id), answer);
    void qc.invalidateQueries({ queryKey: ["guides"] });
    return answer.id;
  };

  /** One save at a time, so a second tap waits for the first and can't make a second guide. */
  const persist = (): Promise<string> => {
    const next = chain.current.then(async () => {
      try {
        return await write();
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 409 && saved.current)
          setTheirs(await apiFetch<GuideView>(`/api/guides/${saved.current.id}`));
        if (err instanceof ApiRequestError && err.status === 404 && saved.current) {
          // Deleted elsewhere meanwhile: the next Save keeps the text as a new guide.
          saved.current = null;
          setSavedId(null);
          throw new DeletedMeanwhile();
        }
        throw err;
      }
    });
    chain.current = next.catch(() => {});
    return next;
  };

  const ready = form.title.trim() !== "" && form.covers !== null;
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const id = await persist();
      // Text typed while it was saving isn't lost: stay, and Save again.
      if (!dirty()) void navigate(`/guides/${id}`, { replace: true });
    } catch (err) {
      if (!(err instanceof ApiRequestError && err.status === 409))
        setError(err instanceof DeletedMeanwhile ? S.deletedMeanwhile : errorText(err));
    }
    setSaving(false);
  };

  const keepMine = () => {
    if (!theirs || !saved.current) return;
    // Only what was changed here goes over their version; the rest becomes theirs.
    const was = saved.current;
    const mine = formRef.current;
    setForm({
      title: mine.title.trim() === was.title ? theirs.title : mine.title,
      body: mine.body === was.body ? theirs.body : mine.body,
      covers: sameThing(mine.covers, was.covers) ? theirs.covers : mine.covers,
    });
    setPhotos((all) => [...theirs.photos, ...all.filter((p) => !theirs.photos.some((t) => t.id === p.id))]);
    saved.current = savedFrom(theirs);
    setTheirs(null);
    void save();
  };
  const takeTheirs = () => {
    if (!theirs) return;
    saved.current = savedFrom(theirs);
    setForm(savedFrom(theirs));
    setPhotos(theirs.photos);
    qc.setQueryData(guideKey(theirs.id), theirs);
    setTheirs(null);
  };

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty() && currentLocation.pathname !== nextLocation.pathname && nextLocation.pathname !== "/login",
  );
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  // Put the cursor where a tool left it, once the new text is in the box. Not under the photo sheet: closing it
  // hands the focus back to its button.
  useEffect(() => {
    if (picking === "photo" || !caret.current || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(...caret.current);
    caret.current = null;
  });

  const selection = (): [number, number] => {
    const el = area.current;
    const end = formRef.current.body.length;
    return el ? [el.selectionStart, el.selectionEnd] : [end, end];
  };
  const tool = (t: Tool) => {
    const out = applyTool(t, formRef.current.body, ...selection());
    caret.current = [out.start, out.end];
    setForm({ body: out.text });
  };
  const addPhoto = (p: Photo) => {
    setPhotos((all) => [...all.filter((x) => x.id !== p.id), p]);
    const out = withPhoto(formRef.current.body, caret.current?.[0] ?? selection()[1], p);
    caret.current = [out.start, out.end];
    setForm({ body: out.text });
  };
  const sendPhoto = async (file: File, caption: string) => {
    // Only a new guide has to be saved for it: edits of an old one wait for Save, so Cancel still drops them.
    const id = saved.current?.id ?? (await persist());
    const data = new FormData();
    data.set("owner_type", "guide");
    data.set("owner_id", id);
    if (caption.trim()) data.set("caption", caption.trim());
    data.set("file", file);
    const photo = await apiFetch<Photo>("/api/photos", { method: "POST", body: data });
    void qc.invalidateQueries({ queryKey: ["guides"] });
    addPhoto(photo);
  };

  const cancelTo = savedId ? `/guides/${savedId}` : "/guides";
  const actions = (
    <span className="guide-actions">
      {wide && (
        <button type="button" className="button-outline" onClick={() => void navigate(cancelTo)}>
          {S.cancel}
        </button>
      )}
      <button
        type="button"
        className="button-primary"
        disabled={!online || saving || !ready}
        onClick={() => void save()}
      >
        {saving ? strings.actions.saving : error ? strings.actions.tryAgain : strings.actions.save}
      </button>
    </span>
  );

  const tools: { tool: Tool; label: string; text: ReactNode }[] = [
    { tool: "heading", label: S.heading, text: "H" },
    { tool: "bold", label: S.bold, text: "B" },
    { tool: "list", label: S.list, text: <Icon name="list" size={20} /> },
    { tool: "if", label: S.ifThen, text: "If →" },
  ];
  const fields = (
    <>
      <TextField
        label={S.fieldTitle}
        required
        maxLength={GUIDE_TITLE_MAX}
        value={form.title}
        onChange={(title) => setForm({ title })}
      />
      <Card className="guide-covers">
        <Row
          title={<span className="field-req">{S.fieldCovers}</span>}
          side={<span className="muted ellipsis">{form.covers ? coversLabel(form.covers) : S.pickCovers}</span>}
          chevron
          onClick={() => setPicking("covers")}
        />
      </Card>
    </>
  );
  const box = (
    <Card>
      <div className="guide-tools" role="toolbar" aria-label={S.tools}>
        {tools.map((t) => (
          <button key={t.tool} type="button" aria-label={t.label} title={t.label} onClick={() => tool(t.tool)}>
            {t.text}
          </button>
        ))}
        <button type="button" aria-label={S.photo} title={S.photo} onClick={() => setPicking("photo")}>
          <Icon name="photo" size={20} />
        </button>
      </div>
      <textarea
        ref={area}
        className="guide-source"
        aria-label={S.text}
        maxLength={GUIDE_BODY_MAX}
        value={form.body}
        onChange={(e) => setForm({ body: e.target.value })}
      />
    </Card>
  );
  const preview = (
    <article className="guide-page">
      <h2 className="guide-preview-title">{form.title}</h2>
      {form.covers && <p className="muted small guide-by">{forLine(form.covers)}</p>}
      {form.body.trim() ? (
        <LazyGuideDoc body={form.body} photos={photos} name={form.title} />
      ) : (
        <p className="muted small">{S.previewEmpty}</p>
      )}
    </article>
  );

  return (
    <section className={wide ? "page stack guide-writing guide-edit" : "page page-narrow stack guide-writing"}>
      <TopBar
        backTo={cancelTo}
        backLabel={wide ? (saved.current?.title ?? S.title) : S.cancel}
        title={initial ? S.edit : S.newTitle}
        menu={actions}
      />
      <h1 className="visually-hidden">{initial ? S.editTitle : S.newTitle}</h1>
      {theirs && (
        <div className="notice-warn stack-tight guide-conflict" role="alert">
          <b>{S.conflict}</b>
          <details className="disclosure">
            <summary className="small">{S.theirs}</summary>
            <h2 className="guide-preview-title">{theirs.title}</h2>
            <LazyGuideDoc body={theirs.body} photos={theirs.photos} name={theirs.title} />
          </details>
          <div className="row-actions">
            <button type="button" className="button-soft" onClick={takeTheirs}>
              {S.useTheirs}
            </button>
            <button type="button" className="button-danger" disabled={!online || saving} onClick={keepMine}>
              {S.keepMine}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!online && <p className="muted small">{strings.offline.editOffline}</p>}
      {wide ? (
        <div className="guide-columns">
          <div className="stack">
            {fields}
            {box}
          </div>
          <section className="stack-tight" aria-label={S.preview}>
            <div className="section-h">
              <h2>{S.preview}</h2>
            </div>
            {preview}
          </section>
        </div>
      ) : (
        <>
          {fields}
          <Segmented
            label={S.view}
            value={view}
            options={[
              { value: "write", label: S.write },
              { value: "preview", label: S.preview },
            ]}
            onChange={setView}
          />
          {view === "write" ? box : preview}
        </>
      )}
      <CoversPicker
        open={picking === "covers"}
        value={form.covers}
        onPick={(c) => {
          setForm({ covers: c });
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
      <GuidePhotoSheet
        open={picking === "photo"}
        guideId={savedId}
        canAdd={savedId !== null || ready}
        send={sendPhoto}
        onPick={(p) => {
          addPhoto(p);
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
      <Sheet
        open={blocker.state === "blocked"}
        title={S.leaveTitle}
        onClose={() => blocker.reset?.()}
        footer={
          <div className="sheet-buttons">
            <button type="button" className="button-soft" onClick={() => blocker.reset?.()}>
              {S.stay}
            </button>
            <button type="button" className="button-danger" onClick={() => blocker.proceed?.()}>
              {S.leave}
            </button>
          </div>
        }
      >
        <p>{S.leaveText}</p>
      </Sheet>
    </section>
  );
}
