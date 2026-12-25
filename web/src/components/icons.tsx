import type { PlantIconName } from "@rhizel/shared";

/** One stroke set: 24 px grid, 1.8 stroke, round caps (UI design §3.4). */
const UI = {
  trays: '<path d="M3 15h18l-2 4H5z"/><path d="M12 4c2 2.6 3.5 4.6 3.5 6.4a3.5 3.5 0 0 1-7 0C8.5 8.6 10 6.6 12 4z"/>',
  dose: '<path d="M14 4l6 6"/><path d="M17 7l-8.5 8.5a2.5 2.5 0 0 1-3.5-3.5L13.5 3.5"/><path d="M5 19l2-2"/>',
  tray: '<path d="M3 9h18v9H3z"/><path d="M3 13.5h18M9 9v9M15 9v9"/>',
  jar: '<path d="M8 3h8v3l1.5 2v12.5h-11V8L8 6z"/><path d="M6.5 12h11"/>',
  glass: '<path d="M6 4h12l-1.5 16h-9z"/><path d="M6.6 10h10.8"/>',
  pot: '<path d="M5 9h14l-1.6 11H6.6z"/><path d="M4 6h16v3H4z"/>',
  today: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><path d="M9 15l2 2 4-4"/>',
  plants: '<path d="M5 19c0-8.5 5.5-14 14-14 0 8.5-5.5 14-14 14z"/><path d="M5 19l8-8"/>',
  places:
    '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  propagate:
    '<path d="M12 20v-8"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6z"/><path d="M12 10.5c0-3 2-5.2 6-5.2 0 3-2 5.2-6 5.2z"/><path d="M7 20h10"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  costs:
    '<path d="M4 7.5h14a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 7.5V7a2 2 0 0 1 2-2h10"/><path d="M20 12.5h-3.5a1.5 1.5 0 0 0 0 3H20"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  forward: '<path d="M9 5l7 7-7 7"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  harvest: '<path d="M4 10h16l-2 9H6z"/><path d="M8.5 10L12 5l3.5 5"/>',
  note: '<path d="M4.5 19.5l4-1 10.5-10.5-3-3L5.5 15.5z"/>',
  photo: '<path d="M4 8h3.5l2-2.5h5L16.5 8H20v11H4z"/><circle cx="12" cy="13.2" r="3.2"/>',
  health: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z"/>',
  stage:
    '<path d="M12 20v-8"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6z"/><path d="M12 10.5c0-3 2-5.2 6-5.2 0 3-2 5.2-6 5.2z"/>',
  move: '<path d="M4 12h16"/><path d="M16 8l4 4-4 4"/><path d="M8 8l-4 4 4 4"/>',
  end: '<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>',
  top_up: '<path d="M12 3.5c3.2 4.2 6 7.6 6 10.9a6 6 0 0 1-12 0c0-3.3 2.8-6.7 6-10.9z"/><path d="M12 11v6M9 14h6"/>',
  change:
    '<path d="M4.5 11a7.5 7.5 0 0 1 13.2-4.3L20 9"/><path d="M20 4.5V9h-4.5"/><path d="M19.5 13a7.5 7.5 0 0 1-13.2 4.3L4 15"/><path d="M4 19.5V15h4.5"/>',
  reading: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4.2-5"/>',
  clean:
    '<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z"/><path d="M18 16l.6 1.4L20 18l-1.4.6L18 20l-.6-1.4L16 18l1.4-.6z"/>',
  flush:
    '<path d="M4 9c2-2 4-2 6 0s4 2 6 0c1.2-1.2 2.6-1.4 4-.6"/><path d="M4 15c2-2 4-2 6 0s4 2 6 0c1.2-1.2 2.6-1.4 4-.6"/>',
  calibrate:
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5"/>',
  water: '<path d="M12 3.5c3.2 4.2 6 7.6 6 10.9a6 6 0 0 1-12 0c0-3.3 2.8-6.7 6-10.9z"/>',
  feed: '<path d="M10 3h4v3l2 3v11.5H8V9l2-3z"/><path d="M8 13h8"/>',
  turn: '<path d="M19.5 12a7.5 7.5 0 1 1-2.7-5.8"/><path d="M19.5 4v4.5H15"/>',
  repot:
    '<path d="M5.5 11h13l-1.8 9H7.3z"/><path d="M4 11h16"/><path d="M12 11V6.5"/><path d="M12 8c-1.6-2-3.6-2.4-5-1.6M12 7c1-2 3-3 5-2.2"/>',
  prune: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4L20 16M8.6 15.6L20 8"/>',
  wipe: '<path d="M4 15l7-7 6 6-7 7z"/><path d="M14 5l5 5"/>',
  mist: '<path d="M8.5 11h6v9.5h-6z"/><path d="M9.5 11V7.5h4V11"/><path d="M13.5 8.5h3"/><path d="M19 6.5h.01M21 8.5h.01M19 10.5h.01"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  shield: '<path d="M12 3l7.5 3.2v5.3c0 5-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.5-7.5-9.5V6.2z"/>',
  warn: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.5"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  offline: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>',
  node: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l3 3M14 9l2 2"/>',
  book: '<path d="M12 6.5C10 5 7.5 4.5 4 4.8v13.7c3.500-.3 6 .2 8 1.7 2-1.5 4.500-2 8-1.700V4.8c-3.500-.3-6 .2-8 1.700zM12 6.5v13.7"/>',
  history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.7-5.8"/><path d="M4.5 4v4.5H9"/><path d="M12 8v4l2.8 1.8"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  code: '<path d="M8 8l-4 4 4 4"/><path d="M16 8l4 4-4 4"/><path d="M14 5l-4 14"/>',
  external:
    '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  clip: '<path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11.5v4.5"/><path d="M12 8h.01"/>',
  flame: '<path d="M12 3c1 3 4 4.6 4 8.6a4 4 0 0 1-8 0c0-1.6.6-2.7 1.5-3.7.2 1.2.8 1.8 1.5 2C11.5 7.4 11 5 12 3z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  wind: '<path d="M3 9h10.5a2.8 2.8 0 1 0-2.8-2.8"/><path d="M3 14h15a3 3 0 1 1-3 3"/><path d="M3 19h6"/>',
  fan: '<circle cx="12" cy="12" r="1.8"/><path d="M12 10.2c-1.5-3.2-.8-7 2-7s3 4.5-2 7zM13.8 12c3.2-1.5 7-.8 7 2s-4.5 3-7-2zM12 13.8c1.5 3.2.8 7-2 7s-3-4.5 2-7zM10.2 12c-3.2 1.5-7 .8-7-2s4.5-3 7 2z"/>',
  area_shelf: '<path d="M5 3v18M19 3v18M5 9h14M5 16h14"/>',
  area_table: '<path d="M3 8h18M6 8v12M18 8v12"/>',
  area_windowsill: '<rect x="6" y="3" width="12" height="13" rx="1.5"/><path d="M12 3v13M6 9.5h12M3 20h18"/>',
  area_floor: '<path d="M3 20h18M8 11h8l-1 9H9z"/>',
  area_other: '<rect x="4" y="4" width="16" height="16" rx="4" stroke-dasharray="3 3.2"/>',
  area_none: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.5 3.5"/>',
} as const;
export type IconName = keyof typeof UI;
export const ICON_NAMES = Object.keys(UI) as IconName[];

const PLANT: Record<PlantIconName, string> = {
  pepper:
    '<path d="M8.5 9.5c-2.8 1.3-3.6 5.4-2.4 8.4 1.2 2.8 3.7 3.2 6 1.6 3-2.1 5.5-5.8 6.1-9.6.3-1.9-1.4-3.1-3.3-2.5-1.9.6-4.3 1-6.4 2.1z"/><path d="M14.5 7.4c-.2-1.8.7-3.3 2.6-4"/>',
  tomato: '<circle cx="12" cy="13.5" r="7"/><path d="M8.5 7.6L12 9.2l3.5-1.6"/><path d="M12 9V4.5"/>',
  berry:
    '<path d="M12 21c-4.2-2-7-6.2-7-9.8 0-2 1.7-3.2 3.6-3.2h6.8c1.9 0 3.6 1.2 3.6 3.2 0 3.6-2.8 7.8-7 9.8z"/><path d="M8 7.5l4-3.5 4 3.5"/><path d="M10 12h.01M14 12h.01M12 15.5h.01M9.5 15h.01M14.5 15h.01"/>',
  herb: '<path d="M12 21V9"/><path d="M12 13.5c-4 0-6.2-2.2-6.2-5.3 3.2 0 6.2 2 6.2 5.3z"/><path d="M12 10.5c3.4 0 5.4-2.1 5.4-5.2-3.2 0-5.4 2.1-5.4 5.2z"/><path d="M12 17.5c3.2 0 5.2-1.6 5.2-4.2-3 0-5.2 1.6-5.2 4.2z"/>',
  leafy:
    '<path d="M4 14c0-5 3.8-9 8-9s8 4 8 9c0 4.6-3.6 7-8 7s-8-2.4-8-7z"/><path d="M12 21V11"/><path d="M12 15.5l-4-3.2"/><path d="M12 13.5l4-3.2"/>',
  cactus:
    '<path d="M10 21V6a2 2 0 0 1 4 0v15"/><path d="M10 14H8a2 2 0 0 1-2-2V9"/><path d="M14 11.5h2a2 2 0 0 0 2-2V7"/><path d="M6.5 21h11"/>',
  foliage:
    '<path d="M12 21v-5.5"/><path d="M12 15.5c-5 0-8-3.2-8-7.2C4 6 6 4 8.2 4c1.5 0 2.9.8 3.8 2 .9-1.2 2.3-2 3.8-2C18 4 20 6 20 8.3c0 4-3 7.2-8 7.2z"/><path d="M8.5 8.5l1.5 2.5M15.5 8.5L14 11"/>',
  flower:
    '<circle cx="12" cy="9" r="1.6"/><path d="M12 7.4c-1.6-3.2 1.6-3.2 0 0zM13.5 8.5c3-1.6 3 1.6 0 0zM10.5 8.5c-3-1.6-3 1.6 0 0z"/><path d="M12 11v10"/><path d="M12 17c-1.6-1.8-3.8-2-5-1.2M12 15.5c1.6-1.8 3.8-2 5-1.2"/>',
  seedling:
    '<path d="M12 20v-8"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6z"/><path d="M12 10.5c0-3 2-5.2 6-5.2 0 3-2 5.2-6 5.2z"/><path d="M7 20h10"/>',
};

function Svg({ paths, size, stroke, className }: { paths: string; size: number; stroke: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: paths are constants in this file, never user input
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  );
}

export function Icon({ name, size = 22, className }: { name: IconName; size?: number; className?: string }) {
  return <Svg paths={UI[name]} size={size} stroke={1.8} className={className} />;
}

export function PlantGlyph({ name, size = 26 }: { name: PlantIconName; size?: number }) {
  return <Svg paths={PLANT[name] ?? PLANT.seedling} size={size} stroke={1.7} />;
}
