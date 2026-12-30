// Mapping raw plain diff lines back to source files, line numbers, sections and written text.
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

export const SECTION = /^\*\*\*[^*].*\*\*\*$/;

/** git's own header lines of a file's part of a diff - not the memento's. */
export const DIFF_HEADER =
  /^(?:diff --git |index |--- |\+\+\+ |@@ |\\ No newline|new file mode |deleted file mode |old mode |new mode |rename from |rename to |similarity index )/;

const MARKDOWN_LINK = /\[([^\]]*)\]\([^)]*\)/g;
const TEST_HEADER = /^---\n(?:.*\n)*?func_id:/;
const DESTINATION_HEADER = /^\+\+\+ (?:b\/)?(.+)$/;

interface IndexedLine {
  line: number;
  written: string;
  normalized: string;
  section?: string;
}

interface IndexedFile {
  name: string;
  isTestFile: boolean;
  lines: IndexedLine[];
}

function normalizeLinks(text: string): string {
  return text.replace(MARKDOWN_LINK, (_match, label: string) => `\`${RESOURCE_MARKER}${label}\``);
}

function indexFile(file: { name: string; text: string }): IndexedFile {
  const normalizedText = file.text.replace(/\r\n?/g, "\n");
  const isTestFile = TEST_HEADER.test(normalizedText);
  const rawLines = normalizedText.replace(/\n+$/, "").split("\n");
  const lines: IndexedLine[] = [];
  let currentSection: string | undefined;

  for (let i = 0; i < rawLines.length; i += 1) {
    const written = rawLines[i]!.trimEnd();
    if (SECTION.test(written.trim())) {
      currentSection = written.trim();
    }
    lines.push({
      line: i + 1,
      written,
      normalized: normalizeLinks(written),
      section: currentSection,
    });
  }
  return { name: file.name, isTestFile, lines };
}

function matchTestFileHeader(target: string, indexed: IndexedFile[]): string | null {
  for (const candidate of indexed) {
    if (!candidate.isTestFile) continue;
    if (candidate.name === target || candidate.name.endsWith(`/${target}`) || target.endsWith(`/${candidate.name}`)) {
      return candidate.name;
    }
  }
  return null;
}

function searchFileFrom(file: IndexedFile, startIdx: number, body: string, used: Set<string> | null): IndexedLine | null {
  for (let i = startIdx; i < file.lines.length; i += 1) {
    const entry = file.lines[i]!;
    if (entry.normalized === body && (!used || !used.has(`${file.name}:${entry.line}`))) {
      return entry;
    }
  }
  for (let i = 0; i < startIdx && i < file.lines.length; i += 1) {
    const entry = file.lines[i]!;
    if (entry.normalized === body && (!used || !used.has(`${file.name}:${entry.line}`))) {
      return entry;
    }
  }
  return null;
}

function orderedCandidates(indexed: IndexedFile[], restrictedFile: string | null, lastFile: string | null): IndexedFile[] {
  if (restrictedFile !== null) {
    const target = indexed.find((f) => f.name === restrictedFile);
    return target ? [target] : [];
  }
  if (lastFile === null) return indexed;
  const prev = indexed.find((f) => f.name === lastFile);
  if (!prev) return indexed;
  return [prev, ...indexed.filter((f) => f.name !== lastFile)];
}

function findMatch(
  body: string,
  indexed: IndexedFile[],
  restrictedFile: string | null,
  last: { file: string; line: number } | null,
  used: Set<string> | null,
): { file: string; entry: IndexedLine } | null {
  for (const file of orderedCandidates(indexed, restrictedFile, last?.file ?? null)) {
    const startIdx = last && last.file === file.name ? last.line : 0;
    const hit = searchFileFrom(file, startIdx, body, used);
    if (hit) return { file: file.name, entry: hit };
  }
  return null;
}

function toWhereEntry(file: string, entry: IndexedLine): DiffWhere[number] {
  const result: DiffWhere[number] = { file, line: entry.line, written: entry.written };
  if (entry.section !== undefined) result.section = entry.section;
  return result;
}

interface LocateState {
  indexed: IndexedFile[];
  where: DiffWhere;
  used: Set<string>;
  last: { file: string; line: number } | null;
  restrictedFile: string | null;
}

function updateRestriction(raw: string, state: LocateState): void {
  if (raw.startsWith("diff --git ")) {
    state.restrictedFile = null;
    return;
  }
  const dest = DESTINATION_HEADER.exec(raw);
  if (dest) state.restrictedFile = matchTestFileHeader(dest[1]!, state.indexed);
}

function locateBlankLine(offset: number, state: LocateState): void {
  const prev = state.last;
  if (!prev || (state.restrictedFile !== null && state.restrictedFile !== prev.file)) return;
  const file = state.indexed.find((f) => f.name === prev.file);
  const next = file?.lines[prev.line];
  if (!next || next.written !== "" || state.used.has(`${prev.file}:${next.line}`)) return;
  state.used.add(`${prev.file}:${next.line}`);
  state.last = { file: prev.file, line: next.line };
  state.where[offset] = toWhereEntry(prev.file, next);
}

function locateRemovalLine(offset: number, body: string, state: LocateState): void {
  if (state.restrictedFile !== null) return;
  const norm = normalizeLinks(body);
  if (norm.trim() === "" || SECTION.test(norm.trim())) return;
  const hit = findMatch(norm, state.indexed, null, state.last, null);
  if (hit) state.where[offset] = toWhereEntry(hit.file, hit.entry);
}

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
    used: new Set(),
    last: null,
    restrictedFile: null,
  };
  const diffLines = diff.replace(/\r\n?/g, "\n").split("\n");

  for (let offset = 0; offset < diffLines.length; offset += 1) {
    const raw = diffLines[offset]!;
    if (DIFF_HEADER.test(raw)) {
      updateRestriction(raw, state);
      continue;
    }
    const prefix = raw[0];
    const body = prefix === "+" || prefix === "-" || prefix === " " ? raw.slice(1).trimEnd() : raw.trimEnd();
    if (prefix === "-") {
      locateRemovalLine(offset, body, state);
    } else if (body === "") {
      locateBlankLine(offset, state);
    } else {
      const hit = findMatch(body, state.indexed, state.restrictedFile, state.last, state.used);
      if (hit) {
        state.used.add(`${hit.file}:${hit.entry.line}`);
        state.last = { file: hit.file, line: hit.entry.line };
        state.where[offset] = toWhereEntry(hit.file, hit.entry);
      }
    }
  }

  return state.where;
}
