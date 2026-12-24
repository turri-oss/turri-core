import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * What turri's agents are told - their tasks, the notes they are sent as they work, the instructions their compaction
 * follows - is written in `genome/prompts`, one Markdown file a prompt, and never in the code. A prompt is named by its
 * path there without `.md`: `regenerate/memento-primer`, `capture/subagent`. The code decides what an agent is told and
 * works out the values; the files say it.
 *
 * A prompt is a template in a small subset of Handlebars, so a prompt file reads as the text the agent gets:
 *
 * - `{{name}}` - a text value the code gives, put in as it is (no escaping).
 * - `{{#if name}} ... {{else}} ... {{/if}}` - a passage kept or left out by a flag the code gives; `{{else}}` is optional.
 * - `{{> area/other}}` - another prompt, in place, given the same values: a passage several prompts share.
 * - `{{!-- ... --}}` - a note for whoever reads the file, which no agent sees.
 * - `\{{` - two braces, as they are.
 *
 * As in Handlebars, a block tag or a note alone on its line takes the line with it, and a partial alone on its line
 * stands for the line: each of its lines indented as the tag is, and nothing left when it renders nothing. The file's
 * last newline is not part of the prompt. Anything else between two braces is an error, and so is a value the prompt
 * does not use or one it needs and is not given: a prompt and the code that fills it never drift apart in silence.
 * `tests/prompts/prompts.test.ts` holds every call in `src/` to the prompt it names, and every prompt file to a call.
 */

/**
 * A build carries its own prompts so the compiled callers never use a later edit in the source checkout. Found from this
 * file's URL, not with `node:path`: prompts are rendered as modules load, and a test that runs turri's code on Windows
 * paths (`tests/system/windows-paths.test.ts`) has `node:path` give them.
 */
const PROMPTS_URL = new URL(new URL(import.meta.url).pathname.endsWith(".js") ? "../genome/prompts/" : "../../genome/prompts/", import.meta.url);
export const PROMPTS_DIR = fileURLToPath(PROMPTS_URL);

/** A broken core installation or prompt contract cannot be fixed by retrying the agent's work. */
export class PromptError extends Error {
  constructor(cause: unknown) {
    super(
      `turri could not use its prompts in ${PROMPTS_DIR}: ${cause instanceof Error ? cause.message : String(cause)}. ` +
        "Check that the core and its prompts match. Rebuild the core (npm run build) or reinstall the package, then restart turri.",
      { cause },
    );
    this.name = "PromptError";
  }
}

/** What a prompt needs from the code, by name: a text to put in, or a flag that keeps a passage. */
export type PromptValueKind = "text" | "flag";

/** The values a prompt is rendered with. */
export type PromptValues = Readonly<Record<string, string | boolean>>;

/** The prompts of one folder. */
export interface PromptLibrary {
  /** The prompt `name`, rendered with `values`: every value it uses, and none it does not. */
  render(name: string, values?: PromptValues): string;
  /** The values the prompt `name` needs, its partials' with them, by name. */
  values(name: string): ReadonlyMap<string, PromptValueKind>;
  /** The prompts the prompt `name` includes, by name. */
  partials(name: string): string[];
}

type IfNode = { kind: "if"; name: string; then: Node[]; else: Node[] };
/** A partial alone on its line stands for the line (`line`): indented as the tag is, its newline gone when it renders nothing. */
type PartialNode = { kind: "partial"; name: string; line?: { indent: string; newline: boolean } };
type Node = { kind: "text"; text: string } | { kind: "value"; name: string } | IfNode | PartialNode;

interface Template {
  nodes: Node[];
  values: Map<string, PromptValueKind>;
}

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const VALUE = /^[A-Za-z][A-Za-z0-9_]*$/;
const TAG = /\\\{\{|\{\{(!--[\s\S]*?--|[^{}]*)\}\}/g;

/** Read the entire folder once, including partials a rare failure might first use hours later. */
export function promptLibrary(dir: string | URL): PromptLibrary {
  const folder = typeof dir === "string" ? pathToFileURL(dir.endsWith("/") || dir.endsWith("\\") ? dir : `${dir}/`) : dir;
  const templates = new Map<string, Template>();
  const sources = new Map<string, string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".md")) continue;
    const name = file.slice(0, -3).replaceAll("\\", "/");
    if (NAME.test(name)) sources.set(name, readFileSync(new URL(`${name}.md`, folder), "utf8").replace(/\r\n/g, "\n"));
  }

  const load = (name: string, including: string[] = []): Template => {
    const cached = templates.get(name);
    if (cached !== undefined) return cached;
    if (!NAME.test(name)) throw new Error(`prompt ${JSON.stringify(name)}: a prompt is named by its path in its folder, lowercase, without .md`);
    if (including.includes(name)) throw new Error(`prompt ${name} includes itself: ${[...including, name].join(" > ")}`);
    const source = sources.get(name);
    if (source === undefined) throw new Error(`prompt ${name}: missing from the prompt snapshot`);
    const template = parse(name, source, (partial) => load(partial, [...including, name]));
    templates.set(name, template);
    return template;
  };

  const render = (nodes: Node[], values: PromptValues): string => {
    let out = "";
    for (const node of nodes) {
      if (node.kind === "text") out += node.text;
      else if (node.kind === "value") out += values[node.name] as string;
      else if (node.kind === "if") out += render(values[node.name] === true ? node.then : node.else, values);
      else {
        const text = withoutLastNewline(render(load(node.name).nodes, values));
        if (node.line === undefined) out += text;
        else if (text.length > 0) out += `${text.replace(/^/gm, node.line.indent)}${node.line.newline ? "\n" : ""}`;
      }
    }
    return out;
  };

  return {
    render(name, values = {}) {
      const template = load(name);
      for (const [value, kind] of template.values) {
        const given = values[value];
        if (given === undefined) throw new Error(`prompt ${name}: no value for {{${kind === "flag" ? "#if " : ""}${value}}}`);
        if (typeof given !== (kind === "flag" ? "boolean" : "string")) {
          throw new Error(`prompt ${name}: ${value} is a ${kind === "flag" ? "flag, a boolean" : "text, a string"} - given a ${typeof given}`);
        }
      }
      for (const value of Object.keys(values)) {
        if (!template.values.has(value)) throw new Error(`prompt ${name}: given ${value}, which it does not use`);
      }
      return withoutLastNewline(render(template.nodes, values));
    },
    values: (name) => load(name).values,
    partials(name) {
      const found: string[] = [];
      const visit = (nodes: Node[]): void => {
        for (const node of nodes) {
          if (node.kind === "partial") found.push(node.name);
          else if (node.kind === "if") {
            visit(node.then);
            visit(node.else);
          }
        }
      };
      visit(load(name).nodes);
      return found;
    },
  };
}

function corePrompts(): PromptLibrary {
  try {
    return promptLibrary(PROMPTS_URL);
  } catch (error) {
    throw new PromptError(error);
  }
}

const library = corePrompts();

/** The prompt `name` in `genome/prompts`, rendered with `values`: every value it uses, and none it does not. */
export function formatPrompt(name: string, values?: PromptValues): string {
  try {
    return library.render(name, values);
  } catch (error) {
    throw new PromptError(error);
  }
}

/** The values the prompt `name` in `genome/prompts` needs, by name. */
export function promptValues(name: string): ReadonlyMap<string, PromptValueKind> {
  return library.values(name);
}

/** The prompts the prompt `name` in `genome/prompts` includes. */
export function promptPartials(name: string): string[] {
  return library.partials(name);
}

function withoutLastNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function parse(name: string, source: string, partial: (name: string) => Template): Template {
  const values = new Map<string, PromptValueKind>();
  const need = (value: string, kind: PromptValueKind, where: string): void => {
    if (!VALUE.test(value)) throw new Error(`prompt ${name}, ${where}: ${JSON.stringify(value)} is not a value's name`);
    const had = values.get(value);
    if (had !== undefined && had !== kind) throw new Error(`prompt ${name}, ${where}: ${value} is used both as a text and as a flag`);
    values.set(value, kind);
  };
  const root: Node[] = [];
  // The open {{#if}} blocks, innermost last: where text goes now.
  const open: Array<{ node: IfNode; inElse: boolean }> = [];
  const into = (): Node[] => {
    const top = open[open.length - 1];
    return top === undefined ? root : top.inElse ? top.node.else : top.node.then;
  };
  const append = (text: string): void => {
    if (text.length === 0) return;
    const nodes = into();
    const last = nodes[nodes.length - 1];
    if (last?.kind === "text") last.text += text;
    else nodes.push({ kind: "text", text });
  };
  const lineOf = (index: number): string => `line ${source.slice(0, index).split("\n").length}`;
  const literal = (text: string, where: number): void => {
    if (text.includes("{{")) throw new Error(`prompt ${name}, ${lineOf(where)}: two braces that open no tag - write \\{{ for them as they are`);
    append(text);
  };

  const triple = source.search(/(?<!\\)\{\{\{/);
  if (triple !== -1) throw new Error(`prompt ${name}, ${lineOf(triple)}: three braces - every value goes in as it is, with two`);
  let at = 0;
  for (const match of source.matchAll(TAG)) {
    const start = match.index;
    let end = start + match[0].length;
    if (match[0] === "\\{{") {
      literal(source.slice(at, start), at);
      append("{{");
      at = end;
      continue;
    }
    const body = (match[1] ?? "").trim();
    const where = lineOf(start);
    let before = source.slice(at, start);
    let line: PartialNode["line"];
    if (body.startsWith("!--") || body.startsWith("#") || body.startsWith("/") || body === "else" || body.startsWith(">")) {
      // Alone on its line: the line goes - its indentation before the tag, and the rest of it and its newline after.
      const lineStart = source.lastIndexOf("\n", start - 1) + 1;
      const newline = source.indexOf("\n", end);
      const lineEnd = newline === -1 ? source.length : newline + 1;
      if (lineStart >= at && source.slice(lineStart, start).trim() === "" && source.slice(end, lineEnd).trim() === "") {
        before = source.slice(at, lineStart);
        line = { indent: source.slice(lineStart, start), newline: source.endsWith("\n", lineEnd) };
        end = lineEnd;
      }
    }
    literal(before, at);
    at = end;
    if (body.startsWith("!--")) continue;
    if (body.startsWith("#")) {
      const [helper, value, ...rest] = body.slice(1).trim().split(/\s+/);
      if (helper !== "if" || value === undefined || rest.length > 0) throw new Error(`prompt ${name}, ${where}: {{${body}}} - the only block is {{#if name}}`);
      need(value, "flag", where);
      const node: IfNode = { kind: "if", name: value, then: [], else: [] };
      into().push(node);
      open.push({ node, inElse: false });
    } else if (body === "else") {
      const top = open[open.length - 1];
      if (top === undefined || top.inElse) throw new Error(`prompt ${name}, ${where}: {{else}} outside an {{#if}}`);
      top.inElse = true;
    } else if (body.startsWith("/")) {
      if (body.slice(1).trim() !== "if" || open.pop() === undefined) throw new Error(`prompt ${name}, ${where}: {{${body}}} closes no {{#if}}`);
    } else if (body.startsWith(">")) {
      const included = body.slice(1).trim();
      for (const [value, kind] of partial(included).values) need(value, kind, `${where}, through ${included}`);
      into().push(line !== undefined ? { kind: "partial", name: included, line } : { kind: "partial", name: included });
    } else {
      need(body, "text", where);
      into().push({ kind: "value", name: body });
    }
  }
  literal(source.slice(at), at);
  if (open.length > 0) throw new Error(`prompt ${name}: {{#if ${open[open.length - 1]!.node.name}}} is never closed`);
  return { nodes: root, values };
}
