import { count } from "./count";

export const aliases = {
  aliases: {
    otherNames: "Other names",
    summary: (n: number) => count(n, "other name"),
    add: "Add a name",
    placeholder: "Another name for it",
    remove: (name: string) => `Remove ${name}`,
    tooMany: "At most 10 other names",
    taken: "Already listed",
    sameAsName: "That is its name already",
    tooLong: "At most 40 characters",
  },
} as const;
