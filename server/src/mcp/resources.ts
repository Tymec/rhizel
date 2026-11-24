import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpDeps } from "./server.js";

type Resource = { uri: string; name: string; title: string; description: string; file: string; section?: true };

/** What /mcp serves as resources. Paths are under DOCS_DIR; the Dockerfile copies each (a test checks). */
export const RESOURCES: readonly Resource[] = [
  {
    uri: "rhizel://docs/grow/readme",
    name: "grow-guides",
    title: "Grow guides",
    description: "Overview of the grow guides and how they fit together",
    file: "grow/README.md",
  },
  {
    uri: "rhizel://docs/grow/germination",
    name: "germination",
    title: "Germination",
    description: "Starting seeds: media, temperature, humidity, timing",
    file: "grow/01-germination.md",
  },
  {
    uri: "rhizel://docs/grow/dwc-setup",
    name: "dwc-setup",
    title: "DWC setup",
    description: "Building a deep water culture system, including the 48 h leak test",
    file: "grow/02-dwc-setup.md",
  },
  {
    uri: "rhizel://docs/grow/maintenance",
    name: "maintenance",
    title: "Maintenance",
    description: "Routine care: top-ups, reservoir changes, pH/EC, cleaning, checks",
    file: "grow/03-maintenance.md",
  },
  {
    uri: "rhizel://docs/grow/crops",
    name: "crops",
    title: "Crops",
    description: "Per-crop notes: targets, stages, quirks",
    file: "grow/04-crops.md",
  },
  {
    uri: "rhizel://docs/water-safety",
    name: "water-safety",
    title: "Water safety",
    description: "Containment, leak detection and the rules every water system follows",
    file: "spec/06-water-safety.md",
  },
  {
    uri: "rhizel://docs/build-template",
    name: "build-template",
    title: "Build template",
    description: "The checklist for planning and building a new system",
    file: "build-template.md",
  },
  {
    uri: "rhizel://docs/glossary",
    name: "glossary",
    title: "Glossary",
    description: "The words Rhizel uses: system, node, addon, equipment, light group, …",
    file: "spec/07-system-model.md",
    section: true,
  },
];

/** Section 0 of the system model: from "## 0." up to the next "## 1". */
export function glossaryOf(markdown: string): string {
  const start = markdown.search(/^## 0\./m);
  if (start < 0) return markdown;
  const rest = markdown.slice(start);
  const end = rest.search(/^## 1/m);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

export function registerResources(server: McpServer, { config }: McpDeps): void {
  for (const r of RESOURCES) {
    server.registerResource(
      r.name,
      r.uri,
      { title: r.title, description: r.description, mimeType: "text/markdown" },
      async (uri) => {
        const text = await readFile(join(config.docsDir, r.file), "utf8");
        return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: r.section ? glossaryOf(text) : text }] };
      },
    );
  }
}
