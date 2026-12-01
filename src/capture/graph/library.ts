import { pythonInterface } from "../python-interface.ts";
import type { CodeMap } from "../map.ts";
import { linesOfFile } from "./evidence-check.ts";
import type { Chunk } from "./sort.ts";

/**
 * A library's public interface where the code is read: what its clients import - the original's tests, its package's
 * exports - is its interface as much as a command is, and a card is where it is first seen. The extractor lists it from
 * the syntax before any card is written (python-interface.ts); each card's agent is told the names its chunk defines,
 * and its card is sent back until each is an `export` of its interface, with its import path and signature.
 */

export interface LibraryName {
  /** The import path a client uses: `plain_parser.plain_file.plain_file_parser`. */
  name: string;
  /** The extractor's row: the declaration with its signature or fields. */
  row: string;
  path: string;
  line: number;
}

/** The library's public interface as the extractor lists it, once a capture: undefined when the codebase is no library. */
const listed = new WeakMap<CodeMap, string | undefined>();
export function libraryOf(map: CodeMap): string | undefined {
  if (!listed.has(map)) listed.set(map, pythonInterface(map, ["."]));
  return listed.get(map);
}

/** The dotted name a row of the extractor's list declares, before its signature or fields. */
export function rowPath(row: string): string {
  return row.replace(/^(?:class|module) /, "").split(/[ (]/)[0]!;
}

/**
 * The public names a chunk defines, each at its line: a function, class or constant of the list whose module's file the
 * chunk holds, defined - or imported, for a package's re-export - within the chunk's lines. A method or a field goes
 * with its class.
 */
export function chunkLibrary(root: string, api: string | undefined, chunk: Chunk): LibraryName[] {
  const rows = [...(api ?? "").matchAll(/^- `([^`\n]+)`$/gm)].map((match) => match[1]!);
  const classes = new Set(rows.filter((row) => row.startsWith("class ")).map(rowPath));
  const found: LibraryName[] = [];
  for (const row of rows) {
    if (row.startsWith("module ")) continue;
    const name = rowPath(row);
    if (!name.includes(".")) continue;
    const owner = name.slice(0, name.lastIndexOf("."));
    if (classes.has(owner)) continue;
    const own = name.slice(owner.length + 1);
    const folder = owner.split(".").join("/");
    // A module's file, under any folder the package sits in (`src/`): a codebase's file names are written with `/`.
    const files = [`${folder}.py`, `${folder}/__init__.py`];
    for (const piece of chunk.files) {
      if (!files.some((file) => piece.path === file || piece.path.endsWith(`/${file}`))) continue;
      const line = definedAt(root, piece.path, own);
      if (line !== undefined && line >= piece.from && line <= piece.to) found.push({ name, row, path: piece.path, line });
    }
  }
  return found;
}

/** The line a module defines a name at: its `def`, `class` or assignment, else the import that brings it in. */
function definedAt(root: string, path: string, name: string): number | undefined {
  const lines = linesOfFile(root, path) ?? [];
  const word = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const defined = new RegExp(`^(?:async\\s+def|def|class)\\s+${word}\\b|^${word}\\s*(?::[^=]*)?=`);
  const imported = new RegExp(`^\\s*(?:from\\s+\\S+\\s+)?import\\b.*\\b${word}\\b|^\\s+${word}\\s*(?:as\\s+\\w+\\s*)?,?\\s*$`);
  const at = lines.findIndex((line) => defined.test(line));
  if (at >= 0) return at + 1;
  const brought = lines.findIndex((line) => imported.test(line));
  return brought >= 0 ? brought + 1 : undefined;
}
