import { normalizeLineEndings } from "./frontmatter.ts";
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

// :Plain: func-id: locate-changes
export const SECTION = /^\*\*\*[^*\n]+\*\*\*$/;

// :Plain: func-id: locate-changes
/** git's own header lines of a file's part of a diff - not the memento's. */
export const DIFF_HEADER =
  /^(?:diff --git |index |--- |\+\+\+ |@@ |\\ No newline|new file mode |deleted file mode |old mode |new mode |rename from |rename to |similarity index )/;

const MARKDOWN_LINK = /\[([^\]\n]+)\]\([^)\n]+\)/g;
const TEST_FRONTMATTER = /^-{3,}[ \t]*\n[\s\S]*?^func_id:[ \t]*\S+[\s\S]*?\n-{3,}[ \t]*(?:\n|$)/m;

interface IndexedLine {
  line: number;
  written: string;
  normalized: string;
  section?: string;
  used: boolean;
}

interface IndexedFile {
  name: string;
  isTestFile: boolean;
  lines: IndexedLine[];
}

interface LocateState {
  indexed: IndexedFile[];
  where: DiffWhere;
  lastFileIdx: number;
  lastLine: number;
  restrictedIdx: number;
}

function normalizeLinks(text: string): string {
  return text.replace(MARKDOWN_LINK, (_match, label: string) => `\`${RESOURCE_MARKER}${label}\``);
}

function indexFile(file: { name: string; text: string }): IndexedFile {
  const normalizedText = normalizeLineEndings(file.text);
  const rawLines = normalizedText.split("\n");
  const lines: IndexedLine[] = [];
  let currentSection: string | undefined;

  for (let i = 0; i < rawLines.length; i++) {
    const written = rawLines[i]!.replace(/[ \t]+$/, "");
    const trimmed = written.trim();
    if (SECTION.test(trimmed)) currentSection = trimmed;
    lines.push({
      line: i + 1,
      written,
      normalized: normalizeLinks(written),
      section: currentSection,
      used: false,
    });
  }
  return { name: file.name, isTestFile: TEST_FRONTMATTER.test(normalizedText), lines };
}

function matchesHeaderPath(headerPath: string, fileName: string): boolean {
  const cleanHeader = headerPath.replace(/^b\//, "").replace(/\\/g, "/");
  const cleanFile = fileName.replace(/\\/g, "/");
  if (cleanHeader === cleanFile) return true;
  return cleanHeader.endsWith(`/${cleanFile}`) || cleanFile.endsWith(`/${cleanHeader}`);
}

function orderedFiles(indexed: IndexedFile[], lastFileIdx: number, restrictedIdx: number): number[] {
  if (restrictedIdx !== -1) return [restrictedIdx];
  const order: number[] = [];
  if (lastFileIdx !== -1) order.push(lastFileIdx);
  for (let i = 0; i < indexed.length; i++) {
    if (i !== lastFileIdx) order.push(i);
  }
  return order;
}

function searchInFile(file: IndexedFile, needle: string, startIndex: number, consume: boolean): IndexedLine | undefined {
  const count = file.lines.length;
  for (let offset = 0; offset < count; offset++) {
    const idx = (startIndex + offset) % count;
    const entry = file.lines[idx]!;
    if (consume && entry.used) continue;
    if (entry.normalized === needle) {
      if (consume) entry.used = true;
      return entry;
    }
  }
  return undefined;
}

function makeHit(fileName: string, entry: IndexedLine): DiffWhere[number] {
  const hit: DiffWhere[number] = { file: fileName, line: entry.line, written: entry.written };
  if (entry.section !== undefined) hit.section = entry.section;
  return hit;
}

function matchBlankAfter(indexed: IndexedFile[], lastFileIdx: number, lastLine: number): IndexedLine | undefined {
  if (lastFileIdx === -1) return undefined;
  const next = indexed[lastFileIdx]!.lines[lastLine];
  if (!next || next.used || next.normalized !== "") return undefined;
  next.used = true;
  return next;
}

function locateRemoval(state: LocateState, offset: number, needle: string): void {
  if (state.restrictedIdx !== -1 || needle === "" || SECTION.test(needle.trim())) return;
  for (const fileIdx of orderedFiles(state.indexed, state.lastFileIdx, -1)) {
    const file = state.indexed[fileIdx]!;
    const start = fileIdx === state.lastFileIdx ? state.lastLine % Math.max(1, file.lines.length) : 0;
    const found = searchInFile(file, needle, start, false);
    if (found) {
      state.where[offset] = makeHit(file.name, found);
      return;
    }
  }
}

function locateAddition(state: LocateState, offset: number, needle: string): void {
  if (needle === "") {
    const blank = matchBlankAfter(state.indexed, state.lastFileIdx, state.lastLine);
    if (blank) {
      state.lastLine = blank.line;
      state.where[offset] = makeHit(state.indexed[state.lastFileIdx]!.name, blank);
    }
    return;
  }
  for (const fileIdx of orderedFiles(state.indexed, state.lastFileIdx, state.restrictedIdx)) {
    const file = state.indexed[fileIdx]!;
    const start = fileIdx === state.lastFileIdx ? state.lastLine % Math.max(1, file.lines.length) : 0;
    const found = searchInFile(file, needle, start, true);
    if (found) {
      state.lastFileIdx = fileIdx;
      state.lastLine = found.line;
      state.where[offset] = makeHit(file.name, found);
      return;
    }
  }
}

function handleDiffHeader(state: LocateState, raw: string): boolean {
  if (raw.startsWith("+++ ")) {
    const headerPath = raw.slice(4).trim();
    state.restrictedIdx = state.indexed.findIndex((file) => file.isTestFile && matchesHeaderPath(headerPath, file.name));
    return true;
  }
  if (raw.startsWith("diff --git ")) {
    state.restrictedIdx = -1;
    return true;
  }
  return DIFF_HEADER.test(raw);
}

// :Plain: func-id: locate-changes
/**
 * Place a ***plain diff's lines in the .plain files they come from - `files`, the module's and every one it
 * reads, named as they are to be shown. A plain diff is of the memento as read, the files it imports laid into
 * it, so its own line numbers are not the file's: each line is found where it is written, the file a line
 * before it was found in first, from there on, and each place once.
 */
export function locateDiffLines(diff: string, files: Array<{ name: string; text: string }>): DiffWhere {
  const state: LocateState = {
    indexed: files.map(indexFile),
    where: {},
    lastFileIdx: -1,
    lastLine: 0,
    restrictedIdx: -1,
  };
  const diffLines = normalizeLineEndings(diff).split("\n");

  for (let offset = 0; offset < diffLines.length; offset++) {
    const raw = diffLines[offset]!;
    if (handleDiffHeader(state, raw)) continue;
    const prefix = raw[0];
    const stripped = prefix === "+" || prefix === "-" || prefix === " " ? raw.slice(1) : raw;
    const needle = normalizeLinks(stripped.replace(/[ \t]+$/, ""));
    if (prefix === "-") locateRemoval(state, offset, needle);
    else locateAddition(state, offset, needle);
  }
  return state.where;
}
