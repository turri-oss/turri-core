/*
 * Standard library template discovery, pairing, and catalogue formatting.
 * Implements `plain:list-stacks`.
 */

import fs from "node:fs";
import path from "node:path";
import { IMPORTS_DIRECTIVE, PLAIN_SOURCE_FILE_EXTENSION, readPlainSourceMetadata } from "./frontmatter.ts";
import { STDLIB_DIR, STDLIB_PREFIX } from "./stdlib.ts";

export type StdlibKind = "backend" | "frontend" | "cli" | "library" | "lang";

/**
 * The ***plain standard library, as the agents that write mementos are told it: every stack's import name,
 * its conformance template and what it is, and where the files are - read from `stdlib/` each time, so
 * what they are told is what is there. Sorted, so the rules block it goes into is the same every turn and
 * stays cached.
 */
export interface StdlibTemplate {
  /** What a module imports it as: `stdlib/backend/python-fastapi`. */
  name: string;
  /** Where it is: turri's `stdlib/backend/python-fastapi.plain`. */
  file: string;
  /** The kind of software it is for - `backend`, `frontend`, `cli`, `library` - or `lang`, a language's. */
  kind: StdlibKind;
  description: string;
  text: string;
  /** The modules its front matter imports, as the parser reads it. */
  imports: string[];
  /** A stack's conformance template, when it has one: `stdlib/backend/conformance/python-fastapi`. */
  conformance?: string;
  /** A conformance template's stack, when it is one's: `stdlib/backend/python-fastapi`. */
  tests?: string;
}

/** The standard library's kinds, in the order they are listed, each with its title. Only the first four have stacks. */
// plain:list-stacks: ordered stdlib kinds and their display titles
export const STDLIB_KINDS: ReadonlyArray<{ kind: StdlibKind; title: string }> = [
  { kind: "backend", title: "Backends" },
  { kind: "frontend", title: "Frontends" },
  { kind: "cli", title: "Command-line tools" },
  { kind: "library", title: "Libraries" },
  { kind: "lang", title: "Languages" },
];

function walkPlainFiles(dir: string, rootDir: string, out: Array<{ rel: string; file: string }>): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkPlainFiles(full, rootDir, out);
    } else if (e.isFile() && e.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
      const rel = path.relative(rootDir, full).split(path.sep).join("/");
      out.push({ rel, file: full });
    }
  }
}

function extractDescription(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith(">") && !trimmed.startsWith("***")) {
      return trimmed.replace(/^[-*+]\s+/, "").trim();
    }
  }
  return "";
}

// plain:list-stacks: test whether a template is a stack (excludes /common, /conformance/, stdlib/lang/)
/** A stack to import - not a kind's `common`, not a conformance template, and not a language's. */
export function isStack(template: Pick<StdlibTemplate, "name">): boolean {
  const n = template.name;
  if (n.endsWith("/common") || n.includes("/conformance/") || n.startsWith("stdlib/lang/")) {
    return false;
  }
  return true;
}

// plain:list-stacks: compute conformance partner name for a stack
export function conformanceOf(stack: string): string {
  const idx = stack.lastIndexOf("/");
  if (idx === -1) return `conformance/${stack}`;
  return `${stack.slice(0, idx)}/conformance/${stack.slice(idx + 1)}`;
}

// plain:list-stacks: read all stdlib templates afresh from dir
export function stdlibTemplates(dir: string = STDLIB_DIR): StdlibTemplate[] {
  const found: Array<{ rel: string; file: string }> = [];
  walkPlainFiles(dir, dir, found);

  const templates: StdlibTemplate[] = [];
  for (const { rel, file } of found) {
    const withoutExt = rel.slice(0, -PLAIN_SOURCE_FILE_EXTENSION.length);
    const name = `${STDLIB_PREFIX}${withoutExt}`;
    const firstPart = withoutExt.split("/")[0] as StdlibKind;
    const kind: StdlibKind = ["backend", "frontend", "cli", "library", "lang"].includes(firstPart) ? firstPart : "library";

    let raw = "";
    try {
      raw = fs.readFileSync(file, "utf-8").trim();
    } catch {
      continue;
    }

    let imports: string[] = [];
    let body = raw;
    try {
      const meta = readPlainSourceMetadata(raw, name);
      if (Array.isArray(meta.metadata[IMPORTS_DIRECTIVE])) {
        imports = meta.metadata[IMPORTS_DIRECTIVE] as string[];
      }
      body = meta.content;
    } catch {
      imports = [];
    }

    templates.push({
      name,
      file,
      kind,
      description: extractDescription(body),
      text: raw,
      imports,
    });
  }

  templates.sort((a, b) => a.name.localeCompare(b.name));

  const byName = new Map(templates.map((t) => [t.name, t]));
  for (const t of templates) {
    if (isStack(t)) {
      const confName = conformanceOf(t.name);
      if (byName.has(confName)) {
        t.conformance = confName;
        byName.get(confName)!.tests = t.name;
      }
    }
  }

  return templates;
}

// plain:list-stacks: count stacks in templates
export function stdlibStackCount(templates: StdlibTemplate[] = stdlibTemplates()): number {
  return templates.filter(isStack).length;
}

// plain:list-stacks: format grouped Markdown catalogue
export function stdlibCatalogue(templates: StdlibTemplate[] = stdlibTemplates(), dir: string = STDLIB_DIR): string {
  const stacks = templates.filter(isStack);
  if (stacks.length === 0) return "";

  const lines: string[] = ["## What there is", "", `Every template is a file in ${dir}.`, ""];

  for (const { kind, title } of STDLIB_KINDS) {
    const group = stacks.filter((s) => s.kind === kind);
    if (group.length === 0) continue;
    lines.push(`### ${title}`, "", "| import | its conformance tests | what it is |", "| --- | --- | --- |");
    for (const s of group) {
      lines.push(`| \`${s.name}\` | \`${s.conformance ?? ""}\` | ${s.description} |`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

// plain:list-stacks: format grouped plain-text description of stdlib stacks
export function describeStdlib(templates: StdlibTemplate[] = stdlibTemplates(), _dir: string = STDLIB_DIR): string {
  const stacks = templates.filter(isStack);
  if (stacks.length === 0) return "No standard library stacks found.";

  const maxWidth = Math.max(...stacks.map((s) => s.name.length));
  const lines: string[] = [`The ***plain standard library - ${stacks.length} stacks:`, ""];

  for (const { kind, title } of STDLIB_KINDS) {
    const group = stacks.filter((s) => s.kind === kind);
    if (group.length === 0) continue;
    lines.push(`${title}:`);
    for (const s of group) {
      lines.push(`  ${s.name.padEnd(maxWidth + 2)}${s.description}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}
