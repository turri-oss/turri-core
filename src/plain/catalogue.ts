// Standard library template discovery, classification and catalogue rendering.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { IMPORTS_DIRECTIVE, readPlainSourceMetadata } from "./frontmatter.ts";
import { STDLIB_DIR } from "./stdlib.ts";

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

export type StdlibKind = "backend" | "frontend" | "cli" | "library" | "lang";

/** The standard library's kinds, in the order they are listed, each with its title. Only the first four have stacks. */
export const STDLIB_KINDS: ReadonlyArray<{ kind: StdlibKind; title: string }> = [
  { kind: "backend", title: "Backends" },
  { kind: "frontend", title: "Frontends" },
  { kind: "cli", title: "Command-line tools" },
  { kind: "library", title: "Libraries" },
  { kind: "lang", title: "Languages" },
];

const DESCRIPTION_LINE = /^description:\s*(.+)$/m;
const VALID_KINDS = new Set<StdlibKind>(["backend", "frontend", "cli", "library", "lang"]);

function walkPlainFiles(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    let isDir = entry.isDirectory();
    let isReg = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const st = statSync(full);
        isDir = st.isDirectory();
        isReg = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) walkPlainFiles(full, out);
    else if (isReg && entry.name.endsWith(".plain")) out.push(full);
  }
}

function readImportsSafe(text: string): string[] {
  try {
    const meta = readPlainSourceMetadata(text).metadata[IMPORTS_DIRECTIVE];
    return Array.isArray(meta) ? meta.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** A stack to import - not a kind's `common`, not a conformance template, and not a language's. */
export function isStack(template: Pick<StdlibTemplate, "name">): boolean {
  return !template.name.endsWith("/common") && !template.name.includes("/conformance/") && !template.name.startsWith("stdlib/lang/");
}

export function conformanceOf(stack: string): string {
  const slash = stack.lastIndexOf("/");
  return `${stack.slice(0, slash)}/conformance/${stack.slice(slash + 1)}`;
}

export function stdlibTemplates(dir: string = STDLIB_DIR): StdlibTemplate[] {
  const root = resolve(dir);
  const files: string[] = [];
  walkPlainFiles(root, files);

  const templates: StdlibTemplate[] = [];
  for (const file of files) {
    const rel = relative(root, file).split(sep).join("/");
    const name = `stdlib/${rel.replace(/\.plain$/, "")}`;
    const firstSegment = rel.split("/")[0] as StdlibKind;
    if (!VALID_KINDS.has(firstSegment)) continue;

    let text: string;
    try {
      text = readFileSync(file, "utf8").trim();
    } catch {
      continue;
    }

    const description = (DESCRIPTION_LINE.exec(text)?.[1] ?? "").trim();
    const imports = readImportsSafe(text);
    templates.push({ name, file, kind: firstSegment, description, text, imports });
  }

  templates.sort((a, b) => a.name.localeCompare(b.name));

  const byName = new Map(templates.map((t) => [t.name, t]));
  for (const template of templates) {
    if (!isStack(template)) continue;
    const partnerName = conformanceOf(template.name);
    const partner = byName.get(partnerName);
    if (partner) {
      template.conformance = partnerName;
      partner.tests = template.name;
    }
  }

  return templates;
}

export function stdlibStackCount(templates: StdlibTemplate[] = stdlibTemplates()): number {
  return templates.filter(isStack).length;
}

export function stdlibCatalogue(templates: StdlibTemplate[] = stdlibTemplates(), dir: string = STDLIB_DIR): string {
  if (templates.length === 0) return "";

  const names = new Set(templates.map((t) => t.name));
  const lines: string[] = [
    "## What there is",
    "",
    `Every template is a file in ${dir}: \`stdlib/backend/python-fastapi\` is \`${dir}/backend/python-fastapi.plain\`. Read the ones a module imports - the stack, its language, its kind's \`common\`, and their conformance templates - before writing its functional specs.`,
  ];

  for (const { kind, title } of STDLIB_KINDS) {
    if (kind === "lang") continue;
    const kindStacks = templates.filter((t) => t.name.startsWith(`stdlib/${kind}/`) && isStack(t));
    if (kindStacks.length === 0) continue;
    lines.push("", `### ${title}`, "", "| import | its conformance tests | what it is |", "| --- | --- | --- |");
    for (const template of kindStacks) {
      const confCell = names.has(conformanceOf(template.name)) ? `\`${conformanceOf(template.name)}\`` : "none";
      lines.push(`| \`${template.name}\` | ${confCell} | ${template.description} |`);
    }
  }

  const shared = templates.filter((t) => t.name.endsWith("/common") || t.name.startsWith("stdlib/lang/"));
  if (shared.length > 0) {
    lines.push("", "### What the stacks import", "", "| template | what it is |", "| --- | --- |");
    for (const template of shared) {
      lines.push(`| \`${template.name}\` | ${template.description} |`);
    }
  }

  return lines.join("\n");
}

export function describeStdlib(templates: StdlibTemplate[] = stdlibTemplates(), dir: string = STDLIB_DIR): string {
  if (templates.length === 0) {
    return "The standard library is empty: turri's stdlib/ folder holds no templates.";
  }

  const stacks = templates.filter(isStack);
  const width = stacks.reduce((max, t) => Math.max(max, t.name.length), 0);
  const lines: string[] = [
    `The ***plain standard library - ${stdlibStackCount(templates)} stacks a module can import instead of writing its implementation reqs:`,
  ];

  for (const { kind, title } of STDLIB_KINDS) {
    if (kind === "lang") continue;
    const kindStacks = stacks.filter((t) => t.name.startsWith(`stdlib/${kind}/`));
    if (kindStacks.length === 0) continue;
    lines.push("", `${title}:`);
    for (const template of kindStacks) {
      lines.push(`  ${template.name.padEnd(width)}  ${template.description}`);
    }
  }

  lines.push(
    "",
    "Import one in a module's frontmatter, and its conformance tests beside it when you want them:",
    "  imports:",
    "    - stdlib/backend/python-flask",
    "    - stdlib/backend/conformance/python-flask",
    "",
    `The templates are in ${dir}. Or ask - "build this as a Flask backend" - and the agent imports it.`,
  );

  return lines.join("\n");
}
