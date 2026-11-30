import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import type { CodeMap, FileKind, MapFile } from "../map.ts";
import { records, text } from "../agents.ts";
import type { Fate } from "./graph.ts";

/**
 * Step 1 of the graph capture: each file's fate decided once, up front - captured, carried into the base folder, read as
 * evidence, or left out - then the captured and the evidence packed into chunks of about 1.5k lines, an agent's read
 * each (docs/capture.md, "1. Sort, carry and chunk"). The map and `kindOf`'s regex label every path; one agent, shown
 * the folders alone, corrects them by folder or glob; code checks every path has one fate and every glob matches.
 */

/**
 * About what one agent reads: a chunk. The design's guess was 1,500 lines; a card of that many took three minutes on
 * plain-parser, on the longest chain of the capture, so a chunk is about 1,000.
 */
export const CHUNK_LINES = Number(process.env.TURRI_CAPTURE_CHUNK_LINES ?? 1000);

/** What the regex's kind means for a file's fate, before the sort agent corrects it. */
export function fateOfKind(kind: FileKind): Fate {
  switch (kind) {
    case "source":
      return "capture";
    case "test":
    case "doc":
    case "contract":
      return "evidence";
    case "manifest":
      return "leave-out";
    case "asset":
    case "other":
      return "carry";
  }
}

export interface SortRule {
  /** A folder (`ext_tests`), a file, or a glob (`**\/*.json`, `docs/images/*`). */
  glob: string;
  fate: Fate;
  why: string;
}

export interface Sorted {
  /** Each file's fate, by path, with why. */
  fates: Map<string, { fate: Fate; why: string }>;
}

/** A glob as a regular expression over a path: `**` any folders, `*` within one name, a bare folder everything under it. */
export function globPattern(glob: string): RegExp {
  const trimmed = glob.replace(/^\.\//, "").replace(/\/+$/, "");
  if (trimmed === "" || trimmed === ".") return /^.*$/;
  let pattern = "";
  for (let at = 0; at < trimmed.length; at += 1) {
    const char = trimmed[at]!;
    if (char === "*" && trimmed[at + 1] === "*") {
      pattern += trimmed[at + 2] === "/" ? "(?:.*/)?" : ".*";
      at += trimmed[at + 2] === "/" ? 2 : 1;
    } else if (char === "*") pattern += "[^/]*";
    else if (char === "?") pattern += "[^/]";
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  // A name with no glob is that file, or everything under that folder.
  return new RegExp(`^${pattern}(?:/.*)?$`);
}

/** The fates: the regex's, then each rule over it in order - the last that matches wins. */
export function sortFiles(map: CodeMap, rules: SortRule[]): Sorted {
  const fates = new Map<string, { fate: Fate; why: string }>();
  const compiled = rules.map((rule) => ({ rule, pattern: globPattern(rule.glob) }));
  for (const file of map.files) {
    let chosen = { fate: fateOfKind(file.kind), why: `${file.kind}, by its name` };
    for (const { rule, pattern } of compiled) if (pattern.test(file.path)) chosen = { fate: rule.fate, why: rule.why };
    fates.set(file.path, chosen);
  }
  return { fates };
}

/** What the sort agent hands over that does not hold: a glob matching nothing, a fate that is none, a rule with no why. */
export function sortProblems(map: CodeMap, rules: SortRule[]): string[] {
  const problems: string[] = [];
  const fates = new Set<Fate>(["capture", "carry", "evidence", "leave-out"]);
  for (const rule of rules) {
    if (!fates.has(rule.fate)) problems.push(`\`${rule.glob}\`: the fate must be capture, carry, evidence or leave-out, not ${rule.fate}.`);
    if (rule.why === "") problems.push(`\`${rule.glob}\`: say why.`);
    const pattern = globPattern(rule.glob);
    if (!map.files.some((file) => pattern.test(file.path))) problems.push(`\`${rule.glob}\` matches no file of the codebase.`);
  }
  if (!map.files.some((file) => sortFiles(map, rules).fates.get(file.path)?.fate === "capture")) problems.push("No file is left to capture: the source the software runs is `capture`.");
  return problems;
}

/** The folders as the sort agent sees them: each folder's files - or, past a few, its count and extensions - with the regex's labels. */
export function folderTree(map: CodeMap): string {
  const byFolder = new Map<string, MapFile[]>();
  for (const file of map.files) {
    const folder = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ".";
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
  }
  const lines: string[] = [];
  for (const [folder, files] of [...byFolder].sort(([a], [b]) => a.localeCompare(b))) {
    const lines_ = files.reduce((sum, file) => sum + file.lines, 0);
    if (files.length <= 12) {
      lines.push(`${folder}/ - ${files.length} file${files.length === 1 ? "" : "s"}, ${lines_} lines`);
      for (const file of files) lines.push(`  ${file.path.split("/").at(-1)} - ${file.kind} -> ${fateOfKind(file.kind)}, ${file.lines} lines`);
    } else {
      const kinds = new Map<string, number>();
      const extensions = new Map<string, number>();
      for (const file of files) {
        const label = `${file.kind} -> ${fateOfKind(file.kind)}`;
        kinds.set(label, (kinds.get(label) ?? 0) + 1);
        const name = file.path.split("/").at(-1)!;
        const extension = name.includes(".") ? name.slice(name.lastIndexOf(".")) : name;
        extensions.set(extension, (extensions.get(extension) ?? 0) + 1);
      }
      lines.push(
        `${folder}/ - ${files.length} files, ${lines_} lines; ${[...extensions].map(([extension, count]) => `${count} ${extension}`).join(", ")}; labelled ${[...kinds].map(([label, count]) => `${count} ${label}`).join(", ")}`,
      );
    }
  }
  return lines.join("\n");
}

export const SORT_TOOL = {
  name: "submit_capture_kinds",
  label: "Submit the files' fates",
  description: "Hand over your corrections to the fates the regex gave the files: each a folder, file or glob, its fate and why. Rules apply in order, the last that matches winning. Call it once; an empty list keeps the regex's fates.",
  parameters: Type.Object({
    rules: Type.Array(
      Type.Object({
        glob: Type.String({ description: "A folder (`ext_tests`), a file, or a glob (`**/*.json`), relative to the codebase." }),
        fate: Type.String({ description: "capture, carry, evidence or leave-out." }),
        why: Type.String({ description: "Why, in a few words: `the end-to-end tests`, `templates the software loads`." }),
      }),
    ),
  }),
  convert: (params: Record<string, unknown>): SortRule[] => records(params.rules).map((rule) => ({ glob: text(rule.glob), fate: text(rule.fate) as Fate, why: text(rule.why) })),
};

export type ChunkType = "source" | "test" | "doc";

export interface Chunk {
  id: string;
  type: ChunkType;
  files: Array<{ path: string; from: number; to: number }>;
  lines: number;
}

/**
 * Which chunks a file of a fate goes to: source when captured; tests or docs when evidence; none when carried or left
 * out. A test's fixtures - the files in a `data/` or `fixtures/` folder - are neither: the agents open one when a test
 * names it, rather than reading them all.
 */
export function chunkTypeOf(file: MapFile, fate: Fate): ChunkType | undefined {
  if (fate === "capture") return "source";
  if (fate !== "evidence" || file.kind === "asset") return undefined;
  if (file.path.split("/").slice(0, -1).some((folder) => FIXTURE_FOLDERS.has(folder.toLowerCase()))) return undefined;
  return file.kind === "doc" ? "doc" : "test";
}

/** The folders a test's fixtures are kept in, by name. */
const FIXTURE_FOLDERS = new Set(["data", "fixtures", "fixture", "testdata", "test-data", "test_data", "snapshots", "__snapshots__", "golden", "samples"]);

/**
 * Files packed in path order into chunks of about `CHUNK_LINES`, small files together, so a folder's files stay side by
 * side; a larger file chunks of its own by line range. Source, tests and docs each apart.
 */
export function chunkFiles(map: CodeMap, sorted: Sorted, size: number = CHUNK_LINES): Chunk[] {
  const chunks: Chunk[] = [];
  for (const type of ["source", "test", "doc"] as ChunkType[]) {
    const files = map.files.filter((file) => chunkTypeOf(file, sorted.fates.get(file.path)!.fate) === type && file.lines > 0).sort((a, b) => a.path.localeCompare(b.path));
    let open: Chunk | undefined;
    const close = () => {
      if (open !== undefined) chunks.push(open);
      open = undefined;
    };
    for (const file of files) {
      if (file.lines > size) {
        close();
        const pieces = Math.ceil(file.lines / size);
        const each = Math.ceil(file.lines / pieces);
        for (let from = 1; from <= file.lines; from += each) {
          const to = Math.min(file.lines, from + each - 1);
          chunks.push({ id: `chunk:${type}:${file.path}:${from}`, type, files: [{ path: file.path, from, to }], lines: to - from + 1 });
        }
        continue;
      }
      if (open !== undefined && open.lines + file.lines > size) close();
      open ??= { id: `chunk:${type}:${file.path}`, type, files: [], lines: 0 };
      open.files.push({ path: file.path, from: 1, to: file.lines });
      open.lines += file.lines;
    }
    close();
  }
  return chunks;
}

/** A chunk's text, every line numbered as the agents cite it: `path:line`. */
export function chunkText(root: string, chunk: Chunk): string {
  return chunk.files
    .map((piece) => {
      let body: string[];
      try {
        body = readFileSync(join(root, ...piece.path.split("/")), "utf8").split("\n");
      } catch {
        body = [];
      }
      const shown = body.slice(piece.from - 1, piece.to).map((line, at) => `${String(piece.from + at).padStart(5)}  ${line}`);
      return `### ${piece.path} (lines ${piece.from}-${piece.to})\n${shown.join("\n")}`;
    })
    .join("\n\n");
}

/** The carried files copied byte for byte into the base folder, `assets/`, at the paths they had. */
export function carry(map: CodeMap, plainDir: string, paths: string[]): void {
  for (const path of paths) {
    const target = join(plainDir, "assets", ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(map.root, ...path.split("/")), target);
  }
}
