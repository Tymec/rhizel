import type { BadgeTier, ScopeMoney } from "@rhizel/shared";
import { strings } from "../../strings";

const ROOF = "M4 11l8-6 8 6v9H4z";
const DOOR = "M10 20v-5h4v5";

/** One little house per tier (board PhoneBadges). A house, never a face, so it never reads as health. */
const HOUSES: Record<BadgeTier, string[]> = {
  freeloader: [ROOF, "M8 20v-3h8v3", "M9 14h6"],
  behind: [ROOF, DOOR, "M12 2.5v1.2M12 5.6v.4"],
  almost: [ROOF, DOOR, "M15 12h3v3h-3z"],
  pays: [ROOF, DOOR, "M16 7V3.5h2V8.5", "M17 2c.8-.6 1.6-.6 2.4 0"],
  landlord: ["M4 13l8-6 8 6v8H4z", "M10 21v-5h4v5", "M8 5l1.5-2.5L12 4.5l2.5-2L16 5"],
  good_looks: [ROOF, DOOR, "M18 3v3M16.5 4.5h3"],
};

export function HouseIcon({ tier }: { tier: BadgeTier }) {
  return (
    <span className={`rent-house rent-${tier}`} data-tier={tier} aria-hidden="true">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="28"
        height="28"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {HOUSES[tier].map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </span>
  );
}

/** The "Paying rent?" joke: house, tier and percent, and the server's line under it. Nothing when there is no badge. */
export function RentBadge({ badge }: { badge: ScopeMoney["badge"] }) {
  if (!badge) return null;
  const name = strings.costs.tiers[badge.tier];
  return (
    <div className="rent-badge">
      <HouseIcon tier={badge.tier} />
      <span>
        <b>{badge.tier === "good_looks" ? name : strings.costs.money.tierPct(name, badge.pct)}</b>
        <br />
        <span className="muted small">{badge.line}</span>
      </span>
    </div>
  );
}
