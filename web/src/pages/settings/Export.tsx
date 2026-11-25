import { Icon } from "../../components/icons";
import { strings } from "../../strings";

const E = strings.exportData;
/** Each is a plain download link to the API; the browser sends the session cookie. */
const CSV = [
  ["plants", E.csv.plants],
  ["harvests", E.csv.harvests],
  ["maintenance", E.csv.maintenance],
  ["readings", E.csv.readings],
  ["journal", E.csv.journal],
] as const;

export function Export() {
  return (
    <>
      <a href="/api/export.json" download className="kit-card kit-row export-main">
        <span className="kit-row-main">
          <span className="kit-row-title">{E.everything}</span>
          <span className="kit-row-sub">{E.everythingHint}</span>
        </span>
        <span className="export-pill">
          <Icon name="download" size={16} />
          JSON
        </span>
      </a>
      <div className="settings-group">
        <h2>{E.spreadsheets}</h2>
      </div>
      <div className="export-grid">
        {CSV.map(([table, label]) => (
          <a
            key={table}
            href={`/api/export/${table}.csv`}
            download
            aria-label={E.csvName(label)}
            className="export-tile"
          >
            <span className="export-tile-name">{label}</span>
            <span className="export-tile-meta">
              <span>CSV</span>
              <Icon name="download" size={16} />
            </span>
          </a>
        ))}
      </div>
      <small className="muted small">{E.photos}</small>
    </>
  );
}
