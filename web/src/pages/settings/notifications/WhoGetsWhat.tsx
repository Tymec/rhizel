import { type DeviceView, type TargetView, TOPIC_WORDS, TOPICS, type Topics } from "@rhizel/shared";
import { useDeviceTopics, usePatchTarget } from "../../../api/notifyQueries";
import { Icon } from "../../../components/icons";
import { errorText } from "../../../components/SaveForm";
import { useToast } from "../../../components/Toast";
import { strings } from "../../../strings";
import { toggleTopic } from "../notifyWords";
import { GroupLabel } from "./parts";

const T = strings.notify;
const COLS = ["*", ...TOPICS] as const;

/** Wide screens (M5a design §3): every phone and service against every category, in one table. */
export function WhoGetsWhat({
  devices,
  targets,
  name,
}: {
  devices: DeviceView[];
  targets: TargetView[];
  name: (d: DeviceView) => string;
}) {
  const setDevice = useDeviceTopics();
  const patch = usePatchTarget();
  const toast = useToast();
  const fail = (err: unknown) => toast.show(errorText(err));
  const rows = [
    ...devices.map((d) => ({
      key: d.id,
      title: name(d),
      service: false,
      topics: d.topics,
      save: (topics: Topics) => setDevice.mutate({ id: d.id, topics }, { onError: fail }),
    })),
    ...targets.map((t) => ({
      key: t.id,
      title: t.name,
      service: true,
      topics: t.topics,
      save: (topics: Topics) => patch.mutate({ id: t.id, patch: { topics } }, { onError: fail }),
    })),
  ];
  if (!rows.length) return null;
  return (
    <section className="stack-tight" aria-label={T.whatEach}>
      <GroupLabel>{T.whoGetsWhat}</GroupLabel>
      <div className="kit-card who-card">
        <div className="who-table-wrap">
          <table className="who-table" aria-label={T.whoGetsWhat}>
            <caption className="visually-hidden">{T.whoGetsWhat}</caption>
            <thead>
              <tr>
                <th scope="col">{T.deviceOrService}</th>
                {COLS.map((c) => (
                  <th key={c} scope="col">
                    {c === "*" ? T.everything : TOPIC_WORDS[c].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const all = r.topics.includes("*");
                return (
                  <tr key={r.key}>
                    <th scope="row">
                      <b>{r.title}</b> {r.service && <span className="muted small">{T.serviceTag}</span>}
                    </th>
                    {COLS.map((c) => {
                      const label = `${r.title}: ${c === "*" ? T.everything : TOPIC_WORDS[c].label}`;
                      return (
                        <td key={c}>
                          <input
                            type="checkbox"
                            className="who-toggle"
                            aria-label={label}
                            checked={c === "*" ? all : all || r.topics.includes(c)}
                            disabled={c !== "*" && all}
                            onChange={() => {
                              const next = toggleTopic(r.topics, c);
                              if (next !== r.topics) r.save(next);
                              else toast.show(T.needOne);
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <details className="who-legend-fold">
          <summary className="small">
            <span>{T.whatEach}</span>
            <Icon name="down" size={15} className="who-legend-chevron" />
          </summary>
          <dl className="topic-what">
            {TOPICS.map((t) => (
              <div key={t}>
                <dt>{TOPIC_WORDS[t].label}</dt>
                <dd className="muted small">{TOPIC_WORDS[t].line}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </section>
  );
}
