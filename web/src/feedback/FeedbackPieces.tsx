import type { Feedback, FeedbackCategory } from "@rhizel/shared";
import { strings } from "../strings";
import "./feedback.css";

const F = strings.feedback;

export function CategoryPill({ category }: { category: FeedbackCategory }) {
  return <span className={`fb-pill fb-pill-${category}`}>{F.categories[category].label}</span>;
}

/** The screen the note was written on, without the query: "/plants/p1". */
export const routeLabel = (f: Feedback) => f.context.route.split("?")[0] || "/";
