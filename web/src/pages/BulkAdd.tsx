import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { useCommitImport, usePreviewImport } from "../api/plantQueries";
import { useSingleFlight } from "../api/singleFlight";
import { Icon } from "../components/icons";
import { TopBar } from "../components/kit";
import { errorText } from "../components/SaveForm";
import { useToast } from "../components/Toast";
import { strings } from "../strings";

/** Paste or pick an inventory (CSV, YAML or the build template's table), preview it, import all or nothing. */
export function BulkAdd() {
  const [text, setText] = useState("");
  const pasteId = useId();
  const [fileName, setFileName] = useState<string | null>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const preview = usePreviewImport();
  const commit = useSingleFlight(useCommitImport());
  const p = preview.data;
  const clean = p && p.errors.length === 0 && p.rows.length > 0 && p.rows.every((r) => r.errors.length === 0);

  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={strings.plants.bulkAdd} />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{strings.plants.bulkAdd}</h1>
          <p className="muted">{strings.bulk.hint}</p>
        </div>
      </header>
      <div className="form-surface stack">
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
        <div className="bulk-actions">
          {/* The browser's own file button would follow the OS language; this one says the app's words. */}
          <label className="bulk-file-pick">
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
            <Icon name="plus" size={17} />
            {fileName ? strings.bulk.fileChosen(fileName) : strings.bulk.chooseFile}
          </label>
          <button
            type="button"
            className="button-main"
            disabled={!text.trim() || preview.isPending}
            onClick={() => preview.mutate(text)}
          >
            {strings.bulk.preview}
          </button>
        </div>
      </div>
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
          onClick={() =>
            commit.mutate(text, {
              onSuccess: (r) => {
                toast.show(strings.bulk.imported(r.created));
                navigate("/plants", { replace: true });
              },
            })
          }
        >
          {strings.bulk.importN(p.rows.length)}
        </button>
      )}
    </section>
  );
}
