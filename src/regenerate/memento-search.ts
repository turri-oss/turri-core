import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byFileText, specKey, type CodeMap } from "../codebase/index.ts";
import { pulseWrote } from "../context/index.ts";
import { extractConceptsFromDefinition } from "../plain/index.ts";
import { conceptsUsed } from "../plan/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { slashed } from "../project/index.ts";

/** A private read root, outside even a build-into application. A preview must never replace a running pulse's files. */
export function snapshotFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "turri-memento-")));
  pulseWrote(folder);
  return folder;
}

type Body = { module: string; funcId: string; spec: string };

/** A resolved, searchable view. File names are fixed, not paths supplied by the memento. */
export function snapshotBrief(
  folder: string,
  input: {
    sections: Array<string | null>;
    specs: Body[];
    scenarios: string | null;
    resources: string | null;
    future?: string | null;
    map?: CodeMap;
    files: string[];
  },
): string {
  const write = (name: string, text: string) => writeFileSync(join(folder, name), `${text}\n`);
  const bodies = input.specs.map((item) => `# ${specKey(item.module, item.funcId)}\n${item.spec}`);
  write("pulse.plain", [...input.sections.filter(Boolean), ...bodies].join("\n\n"));
  write("scenarios.plain", input.scenarios ?? "");
  write("resources.md", input.resources ?? "");
  write("code-map.md", input.map ? byFileText(input.map) : "");
  write("files.md", input.files.join("\n"));
  if (input.future) write("future.plain", input.future);
  return formatPrompt("regenerate/memento-search", { folder: slashed(folder), future: !!input.future });
}

/** Include the transitive definitions of concepts used by the assignment, in their original order. */
export function relevantDefinitions(items: string[], assignment: string): Set<string> {
  const used = conceptsUsed(
    assignment,
    items.map((markdown) => ({ markdown })),
  );
  return new Set(items.filter((text) => extractConceptsFromDefinition(text)[0].some((name) => used.has(name))));
}
