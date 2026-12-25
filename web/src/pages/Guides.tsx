import { useState } from "react";
import { Link } from "react-router";
import { useGuides } from "../api/guideQueries";
import { changedLine, coversLabel } from "../components/guides/words";
import { Icon } from "../components/icons";
import { Card, PageTitle, Row, TopBar } from "../components/kit";
import { useMoreBack } from "../components/moreBack";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";

const S = strings.guides;

/** Every guide, newest change first; the search looks inside the text too. */
export function Guides() {
  const [q, setQ] = useState("");
  const needle = q.trim();
  const guides = useGuides(needle);
  const list = guides.data;
  const add = (
    <Link to="/guides/new" className="button-primary square-button" aria-label={S.add}>
      <Icon name="plus" />
    </Link>
  );
  return (
    <section className="page page-narrow stack">
      <TopBar {...useMoreBack()} menu={add} />
      <PageTitle title={S.title} aside={list && (list.length > 0 || needle) ? S.count(list.length) : undefined} />
      {(needle || (list?.length ?? 0) > 0) && (
        <div className="search-field">
          <Icon name="search" size={18} />
          <input
            type="search"
            className="search-input"
            aria-label={S.search}
            placeholder={S.search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      )}
      {!list ? (
        guides.error ? (
          <p className="form-error" role="alert">
            {loadErrorText(guides.error)}
          </p>
        ) : (
          <Skeleton kind="rows" rows={4} />
        )
      ) : list.length === 0 ? (
        <p className="muted">{needle ? S.none(needle) : S.empty}</p>
      ) : (
        <div className={guides.isPlaceholderData ? "is-stale" : undefined}>
          <Card>
            {list.map((g) => (
              <Row
                key={g.id}
                to={`/guides/${g.id}`}
                title={g.title}
                sub={`${coversLabel(g.covers)} · ${changedLine(g)}`}
                chevron
              />
            ))}
          </Card>
        </div>
      )}
    </section>
  );
}
