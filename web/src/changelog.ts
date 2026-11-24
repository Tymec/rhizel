import { parseChangelog } from "@rhizel/shared";
import md from "../../CHANGELOG.md?raw";

/** The changelog bundled with this build of the app (works offline). A shared test keeps the file in shape. */
export const changelog = parseChangelog(md);
