import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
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

// :Plain: func-id: list-stacks
/** The standard library's kinds, in the order they are listed, each with its title. Only the first four have stacks. */
export const STDLIB_KINDS: ReadonlyArray<{ kind: StdlibKind; title: string }> = [
  { kind: "backend", title: "Backends" },
  { kind: "frontend", title: "Frontends" },
  { kind: "cli", title: "Command-line tools" },
  { kind: "library", title: "Libraries" },
  { kind: "lang", title: "Languages" },
];

const DESCRIPTION_LINE = /^description:\s*(.+)$/m;
const VALID_KINDS = new Set<string>(STDLIB_KINDS.map((entry) => entry.kind));

function walkPlainFiles(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkPlainFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".plain")) out.push(full);
  }
}

function readImports(raw: string): string[] {
  try {
    const { metadata } = readPlainSourceMetadata(raw);
    const imports = metadata[IMPORTS_DIRECTIVE];
    return Array.isArray(imports) ? (imports as string[]) : [];
  } catch {
    return [];
  }
}

// :Plain: func-id: list-stacks
/** A stack to import - not a kind's `common`, not a conformance template, and not a language's. */
export function isStack(template: Pick<StdlibTemplate, "name">): boolean {
  return !template.name.endsWith("/common") && !template.name.includes("/conformance/") && !template.name.startsWith("stdlib/lang/");
}

// :Plain: func-id: list-stacks
export function conformanceOf(stack: string): string {
  const slash = stack.lastIndexOf("/");
  return `${stack.slice(0, slash)}/conformance/${stack.slice(slash + 1)}`;
}

// :Plain: defaults: dir=STDLIB_DIR; func-id: list-stacks
export function stdlibTemplates(dir: string = STDLIB_DIR): StdlibTemplate[] {
  const files: string[] = [];
  walkPlainFiles(dir, files);
  const templates: StdlibTemplate[] = [];

  for (const file of files) {
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const rel = relative(dir, file).split(sep).join("/");
    const name = `stdlib/${rel.replace(/\.plain$/, "")}`;
    const segment = rel.split("/")[0] ?? "";
    const kind: StdlibKind = VALID_KINDS.has(segment) ? (segment as StdlibKind) : "lang";
    const description = DESCRIPTION_LINE.exec(raw)?.[1]?.trim() ?? "";
    templates.push({ name, file, kind, description, text: raw.trim(), imports: readImports(raw) });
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

// :Plain: defaults: templates=stdlibTemplates(); func-id: list-stacks
export function stdlibStackCount(templates: StdlibTemplate[] = stdlibTemplates()): number {
  return templates.filter(isStack).length;
}

// :Plain: defaults: templates=stdlibTemplates(), dir=STDLIB_DIR; func-id: list-stacks
export function stdlibCatalogue(templates: StdlibTemplate[] = stdlibTemplates(), dir: string = STDLIB_DIR): string {
  if (templates.length === 0) return "";
  const names = new Set(templates.map((t) => t.name));
  const sections: string[] = [
    "## What there is",
    `Every template is a file in ${dir}: \`stdlib/backend/python-fastapi\` is \`${dir}/backend/python-fastapi.plain\`. Read the ones a module imports - the stack, its language, its kind's \`common\`, and their conformance templates - before writing its functional specs.`,
  ];

  for (const { kind, title } of STDLIB_KINDS.slice(0, 4)) {
    const stacks = templates.filter((t) => t.name.startsWith(`stdlib/${kind}/`) && isStack(t));
    if (stacks.length === 0) continue;
    const rows = stacks.map((template) => {
      const conf = names.has(conformanceOf(template.name)) ? `\`${conformanceOf(template.name)}\`` : "none";
      return `| \`${template.name}\` | ${conf} | ${template.description} |`;
    });
    sections.push([`### ${title}`, "", "| import | its conformance tests | what it is |", "| --- | --- | --- |", ...rows].join("\n"));
  }

  const shared = templates.filter((t) => !isStack(t) && !t.name.includes("/conformance/"));
  if (shared.length > 0) {
    const rows = shared.map((t) => `| \`${t.name}\` | ${t.description} |`);
    sections.push(["### What the stacks import", "", "| template | what it is |", "| --- | --- |", ...rows].join("\n"));
  }
  return sections.join("\n\n");
}

// :Plain: defaults: templates=stdlibTemplates(), dir=STDLIB_DIR; func-id: list-stacks
export function describeStdlib(templates: StdlibTemplate[] = stdlibTemplates(), dir: string = STDLIB_DIR): string {
  const stacks = templates.filter(isStack);
  if (stacks.length === 0) return "The standard library is empty: turri's stdlib/ folder holds no templates.";

  const width = Math.max(...stacks.map((t) => t.name.length));
  const blocks: string[] = [
    `The ***plain standard library - ${stdlibStackCount(templates)} stacks a module can import instead of writing its implementation reqs:`,
  ];

  for (const { kind, title } of STDLIB_KINDS.slice(0, 4)) {
    const group = stacks.filter((t) => t.name.startsWith(`stdlib/${kind}/`));
    if (group.length === 0) continue;
    const rows = group.map((t) => `  ${t.name.padEnd(width)}  ${t.description}`);
    blocks.push([`${title}:`, ...rows].join("\n"));
  }

  blocks.push(
    [
      "Import one in a module's frontmatter, and its conformance tests beside it when you want them:",
      "  imports:",
      "    - stdlib/backend/python-flask",
      "    - stdlib/backend/conformance/python-flask",
    ].join("\n"),
  );
  blocks.push(`The templates are in ${dir}. Or ask - "build this as a Flask backend" - and the agent imports it.`);
  return blocks.join("\n\n");
}
