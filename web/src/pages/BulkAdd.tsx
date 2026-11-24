import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { apiFetch } from "../api/client";
import { invalidatePlaces } from "../api/queries";
import { Icon } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { errorText } from "../components/SaveForm";
import { useToast } from "../components/Toast";
import { strings } from "../strings";

type PreviewRow = {
  line: number;
  input: { name: string; species: string; stage: string; where: string };
  plant: unknown;
  errors: string[];
  warnings: string[];
};
type Preview = { format: string; errors: { line: number; message: string }[]; rows: PreviewRow[] };

/** Paste or pick an inventory (CSV, YAML or the build template's table), preview it, import all or nothing. */
export function BulkAdd() {
  const [text, setText] = useState("");
  const pasteId = useId();
  const [fileName, setFileName] = useState<string | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const preview = useMutation({
    mutationFn: (t: string) => apiFetch<Preview>("/api/plants/import/preview", { method: "POST", json: { text: t } }),
  });
  const commit = useMutation({
    mutationFn: (t: string) =>
      apiFetch<{ created: number }>("/api/plants/import", { method: "POST", json: { text: t } }),
    onSuccess: (r) => {
      invalidatePlaces(qc);
      toast.show(strings.bulk.imported(r.created));
      navigate("/plants", { replace: true });
    },
  });
  const p = preview.data;
  const clean = p && p.errors.length === 0 && p.rows.length > 0 && p.rows.every((r) => r.errors.length === 0);

  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={strings.plants.bulkAdd} />
      <PageTitle title={strings.plants.bulkAdd} />
      <p className="muted small">{strings.bulk.hint}</p>
      <div className="field">
        <label htmlFor={pasteId}>{strings.bulk.paste}</label>
        <textarea
          id={pasteId}
          className="mono-area"
          rows={8}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            preview.reset();
          }}
        />
      </div>
      {/* The browser's own file button would follow the OS language; this one says the app's words. */}
      <label className="photo-pick">
        <input
          className="visually-hidden"
          type="file"
          accept=".csv,.yaml,.yml,.md,.txt,text/plain,text/csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              setFileName(f.name);
              setText(await f.text());
              preview.reset();
            }
          }}
        />
        <Icon name="plus" />
        {fileName ? strings.bulk.fileChosen(fileName) : strings.bulk.chooseFile}
      </label>
      <button
        type="button"
        className="button-soft"
        disabled={!text.trim() || preview.isPending}
        onClick={() => preview.mutate(text)}
      >
        {strings.bulk.preview}
      </button>
      {preview.error && (
        <p className="form-error" role="alert">
          {errorText(preview.error)}
        </p>
      )}
      {p && p.errors.length > 0 && (
        <ul className="form-error bulk-file-errors">
          {p.errors.map((e) => (
            <li key={`${e.line}-${e.message}`}>{strings.bulk.lineMessage(e.line, e.message)}</li>
          ))}
        </ul>
      )}
      {p && p.rows.length > 0 && (
        <div className="table-scroll">
          <table className="bulk-table">
            <thead>
              <tr>
                <th>{strings.bulk.cols.line}</th>
                <th>{strings.bulk.cols.name}</th>
                <th>{strings.bulk.cols.species}</th>
                <th>{strings.bulk.cols.stage}</th>
                <th>{strings.bulk.cols.where}</th>
                <th>{strings.bulk.cols.status}</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((r) => (
                <tr key={r.line} className={r.errors.length ? "row-error" : r.warnings.length ? "row-warn" : undefined}>
                  <td className="tabular">{r.line}</td>
                  <td>{r.input.name}</td>
                  <td>{r.input.species}</td>
                  <td>{r.input.stage}</td>
                  <td>{r.input.where}</td>
                  <td>
                    {r.errors.map((m) => (
                      <div key={m} className="tone-danger">
                        {m}
                      </div>
                    ))}
                    {r.warnings.map((m) => (
                      <div key={m} className="tone-warn">
                        {m}
                      </div>
                    ))}
                    {!r.errors.length && !r.warnings.length && <span className="tone-ok">{strings.bulk.ok}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {commit.error && (
        <p className="form-error" role="alert">
          {errorText(commit.error)}
        </p>
      )}
      {p && (
        <button
          type="button"
          className="button-main"
          disabled={!clean || commit.isPending}
          onClick={() => commit.mutate(text)}
        >
          {strings.bulk.importN(p.rows.length)}
        </button>
      )}
    </section>
  );
}
