/*
 * Mapping unified diff lines back to original `.plain` files, lines, and sections.
 * Implements `plain:locate-changes`.
 */

import { RESOURCE_MARKER } from "./markdown.ts";

/**
 * Where the lines of a diff are in the .plain files: by a line's place in the diff, the file it is in and its
 * line there. Only lines that are in a file - added and unchanged ones; a removed line is in none now. `written`
 * is the line as the file has it - its links as written, not as the diff reads them - so a host can find it
 * again in the file's text once it is edited; absent in a ledger written before it.
 */
export type DiffWhere = Record<
  number,
  {
    file: string;
    line: number;
    section?: string;
    written?: string;
  }
>;

// plain:locate-changes: section marker regex
export const SECTION = /^\*\*\*([^*]+)\*\*\*\s*$/;

/** git's own header lines of a file's part of a diff - not the memento's. */
// plain:locate-changes: unified diff file header regex
export const DIFF_HEADER = /^(?:diff --git |index |--- |\+\+\+ |@@ |\\ No newline at end of file)/;

function normaliseLinks(line: string): string {
  return line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, `\`${RESOURCE_MARKER}$1\``);
}

interface FileLines {
  name: string;
  raw: string[];
  lines: string[];
  sections: Array<string | undefined>;
  isTestFile: boolean;
}

function prepareFiles(files: Array<{ name: string; text: string }>): FileLines[] {
  return files.map((f) => {
    const rawLines = f.text.replace(/\r\n|\r/g, "\n").split("\n");
    const lines = rawLines.map((l) => normaliseLinks(l.trimEnd()));
    const sections: Array<string | undefined> = [];
    let currentSection: string | undefined;
    for (const l of lines) {
      const m = SECTION.exec(l.trim());
      if (m) currentSection = m[0].trim();
      sections.push(currentSection);
    }
    const isTestFile = f.text.startsWith("---") && /\nfunc_id\s*:/.test(f.text);
    return { name: f.name, raw: rawLines, lines, sections, isTestFile };
  });
}

function matchPath(headerPath: string, fileName: string): boolean {
  const clean = headerPath.replace(/^b\//, "");
  return clean === fileName || clean.endsWith(`/${fileName}`) || fileName.endsWith(`/${clean}`);
}

interface DiffState {
  prepared: FileLines[];
  consumed: Set<string>;
  lastFileIdx: number;
  lastLineIdx: number;
  restrictedFileIdx: number | null;
}

function makeHit(f: FileLines, lineIdx: number): DiffWhere[number] {
  return {
    file: f.name,
    line: lineIdx + 1,
    ...(f.sections[lineIdx] ? { section: f.sections[lineIdx] } : {}),
    written: f.raw[lineIdx]!.trimEnd(),
  };
}

function findUnconsumedLine(f: FileLines, fi: number, trimmed: string, range: [number, number], consumed: Set<string>): number {
  for (let li = range[0]; li < range[1]; li++) {
    if (!consumed.has(`${fi}:${li}`) && f.lines[li] === trimmed) return li;
  }
  return -1;
}

function tryMatchInFile(
  state: DiffState,
  fi: number,
  line: { trimmed: string; written: string },
  opts: { startAfter: number; wrap: boolean },
): DiffWhere[number] | undefined {
  const f = state.prepared[fi]!;
  const len = f.lines.length;
  if (line.trimmed === "") {
    const nextIdx = state.lastLineIdx + 1;
    if (fi === state.lastFileIdx && state.lastLineIdx >= 0 && nextIdx < len && f.lines[nextIdx] === "") {
      const key = `${fi}:${nextIdx}`;
      if (!state.consumed.has(key)) {
        state.consumed.add(key);
        state.lastLineIdx = nextIdx;
        return makeHit(f, nextIdx);
      }
    }
    return undefined;
  }

  const start = Math.max(0, opts.startAfter + 1);
  let li = findUnconsumedLine(f, fi, line.trimmed, [start, len], state.consumed);
  if (li === -1 && opts.wrap) {
    li = findUnconsumedLine(f, fi, line.trimmed, [0, Math.min(start, len)], state.consumed);
  }
  if (li === -1) return undefined;
  state.consumed.add(`${fi}:${li}`);
  state.lastFileIdx = fi;
  state.lastLineIdx = li;
  return makeHit(f, li);
}

function findRemovalHit(prepared: FileLines[], trimmed: string): DiffWhere[number] | undefined {
  if (trimmed.trim() === "" || SECTION.test(trimmed.trim())) return undefined;
  for (const f of prepared) {
    const li = f.lines.indexOf(trimmed);
    if (li !== -1) return makeHit(f, li);
  }
  return undefined;
}

function matchAddOrContext(state: DiffState, trimmed: string, written: string): DiffWhere[number] | undefined {
  const line = { trimmed, written };
  if (state.restrictedFileIdx !== null) {
    const startAfter = state.lastFileIdx === state.restrictedFileIdx ? state.lastLineIdx : -1;
    return tryMatchInFile(state, state.restrictedFileIdx, line, { startAfter, wrap: true });
  }
  if (state.lastFileIdx >= 0) {
    const hit = tryMatchInFile(state, state.lastFileIdx, line, { startAfter: state.lastLineIdx, wrap: true });
    if (hit) return hit;
  }
  for (let fi = 0; fi < state.prepared.length; fi++) {
    if (fi === state.lastFileIdx) continue;
    const hit = tryMatchInFile(state, fi, line, { startAfter: -1, wrap: false });
    if (hit) return hit;
  }
  return undefined;
}

function processDiffLine(state: DiffState, raw: string): DiffWhere[number] | undefined {
  const isRemoval = raw.startsWith("-");
  const content = isRemoval || raw.startsWith("+") || raw.startsWith(" ") ? raw.slice(1) : raw;
  const trimmed = normaliseLinks(content.trimEnd());
  const written = content.trimEnd();
  if (!isRemoval) return matchAddOrContext(state, trimmed, written);
  return state.restrictedFileIdx === null ? findRemovalHit(state.prepared, trimmed) : undefined;
}

// plain:locate-changes: map diff lines to original files, lines, sections and written text
/**
 * Place a ***plain diff's lines in the .plain files they come from - `files`, the module's and every one it
 * reads, named as they are to be shown. A plain diff is of the memento as read, the files it imports laid into
 * it, so its own line numbers are not the file's: each line is found where it is written, the file a line
 * before it was found in first, from there on, and each place once.
 */
export function locateDiffLines(diff: string, files: Array<{ name: string; text: string }>): DiffWhere {
  const result: DiffWhere = {};
  const state: DiffState = {
    prepared: prepareFiles(files),
    consumed: new Set<string>(),
    lastFileIdx: -1,
    lastLineIdx: -1,
    restrictedFileIdx: null,
  };
  const diffLines = diff.replace(/\r\n|\r/g, "\n").split("\n");

  for (let offset = 0; offset < diffLines.length; offset++) {
    const raw = diffLines[offset]!;
    if (raw.startsWith("+++ ")) {
      const foundIdx = state.prepared.findIndex((f) => f.isTestFile && matchPath(raw.slice(4).trim(), f.name));
      state.restrictedFileIdx = foundIdx !== -1 ? foundIdx : null;
      continue;
    }
    if (DIFF_HEADER.test(raw)) continue;
    const hit = processDiffLine(state, raw);
    if (hit) result[offset] = hit;
  }

  return result;
}
