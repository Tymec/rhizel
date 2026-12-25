import { type GuideListItem, relTime } from "@rhizel/shared";
import { strings } from "../../strings";

const S = strings.guides;

/** "All basil", the thing's name, or that it is gone. */
export function coversLabel({ type, name }: GuideListItem["covers"]): string {
  if (name === null) return S.goneCovers;
  return type === "species" ? S.all(name.charAt(0).toLowerCase() + name.slice(1)) : name;
}

export const changedLine = (g: GuideListItem) =>
  S.changed(relTime(g.updated_at), g.changed_by.type === "user" ? S.byYou : S.byAssistant);

/** The line under a guide's title: "For all basil", "For Kitchen". */
export const forLine = (covers: GuideListItem["covers"]) => {
  const label = coversLabel(covers);
  return strings.guides.forLine(covers.type === "species" ? label.replace(/^A/, "a") : label);
};
