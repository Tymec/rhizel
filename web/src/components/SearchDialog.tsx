import { createContext, useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useAreas } from "../api/areaQueries";
import { useGuides } from "../api/guideQueries";
import { useLocations, usePlants, useSpeciesList, useSystems, useVessels } from "../api/queries";
import { type Hit, searchAll } from "../search";
import { strings } from "../strings";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

/** Opens the search dialog; provided by the Shell on wide screens. */
export const OpenSearch = createContext<(() => void) | null>(null);

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title={strings.search.label} onClose={onClose}>
      {open && <SearchBody onClose={onClose} />}
    </Sheet>
  );
}

function SearchBody({ onClose }: { onClose: () => void }) {
  const plants = usePlants();
  const locations = useLocations();
  const areas = useAreas();
  const systems = useSystems();
  const vessels = useVessels();
  const species = useSpeciesList();
  const guides = useGuides();
  const navigate = useNavigate();
  const id = useId();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => {
    const names = new Map((species.data ?? []).map((s) => [s.id, s.names.common]));
    return searchAll(q, {
      plants: plants.data ?? [],
      locations: locations.data ?? [],
      areas: areas.data ?? [],
      systems: systems.data ?? [],
      vessels: vessels.data ?? [],
      guides: guides.data,
      speciesName: (sid) => names.get(sid) ?? sid,
    });
  }, [q, plants.data, locations.data, areas.data, systems.data, vessels.data, guides.data, species.data]);
  const quickPages: Hit[] = useMemo(
    () => [
      { id: "today", title: strings.pages.today, sub: strings.today.todo, to: "/" },
      { id: "plants", title: strings.pages.plants, sub: strings.plants.add, to: "/plants" },
      { id: "places", title: strings.pages.places, sub: strings.places.addRoom, to: "/places" },
      {
        id: "propagation",
        title: strings.pages.propagation,
        sub: strings.propagation.addVesselTitle,
        to: "/propagation",
      },
      { id: "activity", title: strings.activity.title, sub: strings.activity.sub, to: "/activity" },
      { id: "gallery", title: strings.gallery.title, sub: strings.gallery.navSub, to: "/gallery" },
      { id: "guides", title: strings.guides.title, sub: strings.guides.navSub, to: "/guides" },
      { id: "settings", title: strings.pages.settings, sub: strings.settings.sections.general, to: "/settings" },
    ],
    [],
  );
  const empty = !q.trim();
  const flat = empty ? quickPages : [...results.plants, ...results.places, ...results.guides, ...results.pages];
  const go = (h: Hit) => {
    onClose();
    void navigate(h.to);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const hit = flat[active];
    if (e.key === "ArrowDown") setActive((a) => Math.max(0, Math.min(flat.length - 1, a + 1)));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && hit) go(hit);
    else return;
    e.preventDefault();
  };
  const optId = (i: number) => `${id}-opt-${i}`;
  useEffect(() => {
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [id, active]);
  const group = (label: string, hits: Hit[], offset: number) =>
    hits.length > 0 && (
      <div role="group" aria-label={label} className="search-group">
        <div className="month-h">{label}</div>
        {hits.map((h, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox input handles the keys (aria-activedescendant)
          // biome-ignore lint/a11y/useFocusableInteractive: options stay unfocusable in the combobox pattern
          <div
            key={h.to}
            id={optId(offset + i)}
            role="option"
            aria-selected={active === offset + i}
            className="search-hit"
            onMouseEnter={() => setActive(offset + i)}
            onClick={() => go(h)}
          >
            <span className="search-hit-main">
              <b className="ellipsis">{h.title}</b>
              <span className="muted small ellipsis">{h.sub}</span>
              {h.also && <span className="search-also muted small ellipsis">{strings.search.alsoCalled(h.also)}</span>}
            </span>
            <Icon name="forward" size={15} />
          </div>
        ))}
      </div>
    );

  return (
    <>
      <div className="search-input-wrap">
        <Icon name="search" size={18} />
        <input
          role="combobox"
          aria-label={strings.search.label}
          aria-expanded={flat.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={flat[active] ? optId(active) : undefined}
          aria-autocomplete="list"
          className="search-input"
          placeholder={strings.search.hint}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </div>
      <div id={`${id}-list`} role="listbox" aria-label={strings.search.label} className="search-results">
        {empty ? (
          group(strings.search.pages, quickPages, 0)
        ) : (
          <>
            {group(strings.search.plants, results.plants, 0)}
            {group(strings.search.places, results.places, results.plants.length)}
            {group(strings.guides.title, results.guides, results.plants.length + results.places.length)}
            {group(strings.search.pages, results.pages, flat.length - results.pages.length)}
          </>
        )}
      </div>
      {!empty && flat.length === 0 && <p className="muted small">{strings.search.none(q.trim())}</p>}
      <div className="search-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> Navigate
        </span>
        <span>
          <kbd>↵</kbd> Open
        </span>
        <span>
          <kbd>Esc</kbd> Close
        </span>
      </div>
    </>
  );
}
