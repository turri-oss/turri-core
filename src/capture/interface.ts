import { covers, filesOf } from "./area.ts";
import type { Assembly } from "./assemble.ts";
import { INTERFACE_KINDS, type CodeMap } from "./map.ts";
import type { CapturedFeature, CapturedSpec, CaptureState, InterfaceEntry, InterfaceExclusion, InterfaceSurface } from "./state.ts";
import { MAX_RESOURCE_CHARS } from "../regenerate/resources.ts";

/**
 * The software's interface, as capture holds it: what a user, a client or a script calls by name - its commands,
 * arguments, options, routes, screens and the environment variables it reads - is the contract the regenerated code must
 * keep, call for call, never guessed, never left out as obvious. It is taken from the code as data - each entry's
 * literals checked against the code it cites (checks.ts) - and written as each part's interface reference, a linked
 * resource that every functional spec about it carries through the part's interface concept: exact where prose would
 * paraphrase. The ***plain is then matched against it: what no functional spec names goes to a writer of its own, and
 * what still is not named is reported.
 */

/** A piece of the interface by its kind and name: a map's surface, or an entry of the reference. */
interface Named {
  kind: string;
  name: string;
}

/** A segment of a route's path that is a parameter, however its framework writes one: `<int:id>`, `{id}`, `:id`, `[id]`, `*`, a regex group. */
const PARAMETER = /[<{([:*]/;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A route's or a screen's path, its method or Rails' `resources` taken off. */
function pathOf(name: string): string {
  return name.startsWith("resources ") ? `/${name.slice("resources ".length)}` : name.replace(/^[A-Z]+\s+/, "");
}

/**
 * How ***plain names a piece of the interface: an option, a command, an argument or an environment variable as a token of
 * its own (`--proxy`, not `--proxy-all`; an option with a long form by it); a route or a screen by its path, whatever its
 * method, under any prefix (a blueprint's `/api`), its parameters written any way (`/notes/<int:id>` is named by
 * `/notes/{id}` and by `/notes/42`), and not by a longer path alone.
 */
function namePattern(named: Named): RegExp {
  if (named.kind === "option") {
    const forms = named.name.split(/[\s,]+/).filter((form) => form.startsWith("-"));
    const long = forms.find((form) => form.startsWith("--")) ?? forms[0] ?? named.name;
    return new RegExp(`(?<![\\w-])${escaped(long)}(?![\\w-])`);
  }
  if (named.kind !== "route" && named.kind !== "screen") return new RegExp(`(?<![\\w-])${escaped(named.name)}(?![\\w-])`);
  const segments = pathOf(named.name).split("/").filter((segment) => segment !== "");
  if (segments.length === 0) return /(?<![\w.-])\/(?![\w/{<:*[-])/;
  const pattern = segments.map((segment) => (PARAMETER.test(segment) ? "[^/\\s`'\")]+" : escaped(segment))).join("/");
  // Anything may come before it - a prefix's segment, a host - but nothing that makes the path longer after it.
  return new RegExp(`/${pattern}/?(?![\\w/{<:*[-])`);
}

/** Whether ***plain text names a piece of the interface. */
export function namedIn(named: Named, text: string): boolean {
  return namePattern(named).test(text);
}

/**
 * Whether a line names a piece of the interface by the very name the code gives it - an option by one of its names, a
 * route or a screen by its path as written, parameters and all: how a writer says which it dropped. Looser, a parameter
 * would match any value, and a dropped `/notes/raw` would answer for `/notes/<int:id>`.
 */
export function namedExactly(named: Named, line: string): boolean {
  if (named.kind === "option") return named.name.split(/[\s,]+/).some((form) => form.startsWith("-") && new RegExp(`(?<![\\w-])${escaped(form)}(?![\\w-])`).test(line));
  if (named.kind === "route" || named.kind === "screen") return line.includes(pathOf(named.name));
  return namedIn(named, line);
}

const KIND_WORDS: Record<string, string> = { env: "environment variable" };

/** A piece of the interface as a person and an agent read it: `--proxy` (option, httpie/cli/definition.py). */
export function shownSurface(surface: InterfaceSurface): string {
  return `\`${surface.name}\` (${KIND_WORDS[surface.kind] ?? surface.kind}, ${surface.path})`;
}

/** The interface the map found among some paths - neither tests nor what is left out - surface by surface. */
export function interfaceIn(map: CodeMap, paths: string[], leftOut: string[] = []): InterfaceSurface[] {
  return filesOf(map, paths)
    .filter((file) => file.kind !== "test" && !leftOut.some((path) => covers(path, file.path)))
    .flatMap((file) => {
      const seen = new Set<string>();
      return file.surfaces
        .filter((surface) => INTERFACE_KINDS.has(surface.kind) && !seen.has(`${surface.kind} ${surface.name}`) && seen.add(`${surface.kind} ${surface.name}`))
        .map((surface) => ({ path: file.path, kind: surface.kind, name: surface.name }));
    });
}

/** Everything the survey and the splits and outlines left out, by path. */
export function leftOutPaths(state: CaptureState): string[] {
  return [...(state.survey?.leftOut ?? []), ...Object.values(state.areas).flatMap((area) => area.leftOut ?? [])].map((item) => item.path);
}

/** The file an entry is defined in: its `where`, the line taken off. */
export function entryFile(entry: Pick<InterfaceEntry, "where">): string {
  return entry.where.replace(/:\d+$/, "");
}

/** An entry as a piece of the interface to name: an option by all its names, so the long one is looked for. */
export function entrySurface(entry: InterfaceEntry): InterfaceSurface {
  return { path: entryFile(entry), kind: entry.kind, name: entry.kind === "option" ? [entry.name, ...entry.aliases].join(", ") : entry.name };
}

/** A part's interface reference as its agents took it: every entry, every exclusion, and the batches that failed. */
export function referenceOf(state: CaptureState, part: string): { entries: InterfaceEntry[]; excluded: InterfaceExclusion[]; failed: string[] } {
  const batches = Object.entries(state.interfaces?.[part] ?? {});
  return {
    entries: batches.flatMap(([, batch]) => ("entries" in batch ? batch.entries : [])),
    excluded: batches.flatMap(([, batch]) => ("excluded" in batch ? batch.excluded : [])),
    failed: batches.flatMap(([files, batch]) => ("failed" in batch ? [`${files}: ${batch.failed}`] : [])),
  };
}

/** The entries defined in some paths - where they are, or where their literals come from. */
export function entriesIn(entries: InterfaceEntry[], paths: string[]): InterfaceEntry[] {
  return entries.filter((entry) => [entryFile(entry), ...entry.also].some((file) => paths.some((path) => covers(path, file))));
}

/** Where a part's interface reference is, in the captured project - as the ***plain links it; a long one's later files after. */
export function referencePath(part: string, file = 1): string {
  return file === 1 ? `resources/interface/${part}.md` : `resources/interface/${part}-${file}.md`;
}

/** The concept a part's interface goes by - `:HttpieInterface:` - its definition linking the reference. */
export function interfaceConcept(part: string): string {
  const words = part.split(/[^A-Za-z0-9]+/).filter((word) => word !== "");
  return `:${words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join("")}Interface:`;
}

/** The definition of a part's interface concept: what it is, and the reference that holds it exactly - each of its files. */
export function interfaceDefinition(part: string, files = 1): string {
  const links =
    files <= 1
      ? `[its interface reference](${referencePath(part)}) lists it`
      : `its interface reference lists it, in ${files} parts (${Array.from({ length: files }, (_, at) => `[its interface reference, part ${at + 1}](${referencePath(part, at + 1)})`).join(", ")})`;
  return (
    `${interfaceConcept(part)} is every command, argument, option, route and environment variable of ${part} a user, a client or a script calls, ` +
    `each exactly as ${links}: every name it has, what it takes, its choices, its default and its help.`
  );
}

/** The modules an extractor's list of a library's public interface names - `plain_parser.project` - each a line of its own. */
export function publicModules(api: string | undefined): string[] {
  return [...(api ?? "").matchAll(/^- `([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)`$/gm)].map((match) => match[1]!);
}

/**
 * The implementation req that keeps a library's modules where its clients import them from. The reference lists each
 * module by its path, as names only: told only to keep the names, the coding agents laid the package out as they liked,
 * and the original's tests could not import `plain_parser.plain_file`.
 */
export function modulesReq(part: string, modules: string[]): string {
  return `The :Implementation:'s public modules are those ${interfaceConcept(part)} lists, each at that import path, its names in it: ${modules.map((module) => `\`${module}\``).join(", ")}.`;
}

/**
 * A library's public names as functional specs, one a public module and one for the package's own names, each listing
 * its names with their signatures. A coding agent builds what the functional specs ask for and reads a linked resource
 * as context: given the names only in the reference, and the modules by an implementation req, it built the modules
 * but functions of its own in them, and the original's tests could not call `plain_file.plain_file_parser`. Written
 * last in the part's last module, they are built on the code of every functional spec before them.
 */
export function librarySpecs(api: string | undefined): CapturedSpec[] {
  const modules = publicModules(api);
  if (modules.length === 0) return [];
  const root = modules[0]!.split(".")[0]!;
  const names = new Map<string, string[]>([[root, []], ...modules.map((module): [string, string[]] => [module, []])]);
  for (const [, entry] of (api ?? "").matchAll(/^- `([^`\n]+)`$/gm)) {
    const klass = entry!.startsWith("class ");
    const path = klass ? entry!.slice("class ".length) : entry!;
    if (names.has(path)) continue;
    const owner = [...modules].sort((a, b) => b.length - a.length).find((module) => path.startsWith(`${module}.`)) ?? (path.startsWith(`${root}.`) ? root : undefined);
    if (owner === undefined) continue;
    names.get(owner)!.push(`${klass ? "class " : ""}${path.slice(owner.length + 1)}`);
  }
  const listed = (list: string[]) => list.map((name) => `- \`${name}\``).join("\n");
  const bare = modules.filter((module) => names.get(module)!.length === 0);
  const specs: CapturedSpec[] = [];
  const rootNames = names.get(root)!;
  if (rootNames.length > 0 || bare.length > 0) {
    specs.push({
      funcId: "library-package",
      text: [
        ...(rootNames.length > 0 ? [`The library's package \`${root}\`, which its clients import, has these names itself, each with the signature given, doing what the functional specs before this one describe - built on their code, not beside it:`, listed(rootNames)] : []),
        ...(bare.length > 0 ? [`${bare.map((module) => `\`${module}\``).join(", ")} ${bare.length === 1 ? "is a module" : "are modules"} of the library its clients import from ${bare.length === 1 ? "that path" : "those paths"}.`] : []),
      ].join("\n"),
      conformance: [],
      acceptance: [],
    });
  }
  for (const module of modules) {
    if (names.get(module)!.length === 0) continue;
    specs.push({
      funcId: `library-${module.split(".").slice(1).join("-").replace(/_/g, "-")}`,
      text: `The library's module \`${module}\`, which its clients import from that path, has these names, each with the signature given, doing what the functional specs before this one describe - built on their code, not beside it:\n${listed(names.get(module)!)}`,
      conformance: [],
      acceptance: [],
    });
  }
  return specs;
}

/** A part's whole interface reference: the entries its agents took, then the public interface an extractor listed. */
export function referenceText(part: string, entries: InterfaceEntry[], api: string | undefined): string {
  // An extractor's list says its own heading; the Python helper's is its imports.
  return renderReference(part, entries) + (api ? (api.startsWith("## ") ? `\n${api}\n` : `\n## Public Python imports\n\n${api}\n`) : "");
}

/**
 * A part's interface reference as the files it is written in. An agent that regenerates the code is shown a linked
 * resource only so far (MAX_RESOURCE_CHARS) and the rest cut, so a longer one is written in parts short enough to be
 * shown whole: its sections kept together where they fit, a longer one cut between its entries, its headings repeated.
 */
export function referenceFiles(part: string, text: string): Array<[string, string]> {
  if (text.length <= MAX_RESOURCE_CHARS) return [[referencePath(part), text]];
  // Room for the heading each later file opens with.
  const limit = MAX_RESOURCE_CHARS - 200;
  const sections: string[][] = [];
  for (const line of text.trimEnd().split("\n")) {
    if (sections.length === 0 || line.startsWith("## ")) sections.push([line]);
    else sections[sections.length - 1]!.push(line);
  }
  const pieces: string[] = [];
  for (const section of sections) {
    if (section.join("\n").length <= limit) {
      pieces.push(section.join("\n"));
      continue;
    }
    const heading = section[0]!;
    let sub: string | undefined;
    let piece: string[] = [heading];
    for (const line of section.slice(1)) {
      const entry = line.startsWith("- ") || line.startsWith("### ");
      if (entry && piece.length > 2 && [...piece, line].join("\n").length > limit) {
        pieces.push(piece.join("\n"));
        piece = [`${heading} (continued)`, "", ...(sub !== undefined && !line.startsWith("### ") ? [sub, ""] : [])];
      }
      if (line.startsWith("### ")) sub = line;
      piece.push(line);
    }
    pieces.push(piece.join("\n"));
  }
  const bodies: string[] = [];
  for (const piece of pieces) {
    const last = bodies.length - 1;
    if (last >= 0 && `${bodies[last]}\n${piece}`.length <= limit) bodies[last] = `${bodies[last]}\n${piece}`;
    else bodies.push(piece);
  }
  const count = bodies.length;
  return bodies.map((body, at) => {
    const text = at === 0 ? body.replace(/^# .*$/m, (title) => `${title}, part 1 of ${count}`) : `# The interface of ${part}, part ${at + 1} of ${count}\n\n${body}`;
    return [referencePath(part, at + 1), `${text.trimEnd()}\n`];
  });
}

const quoted = (value: string) => `\`${value}\``;

/** One entry of the reference, as a line and the lines under it. */
function entryLines(entry: InterfaceEntry): string[] {
  const facts = [
    ...(entry.aliases.length > 0 ? [`also ${entry.aliases.map(quoted).join(", ")}`] : []),
    ...(entry.takes !== undefined ? [`takes ${quoted(entry.takes)}`] : []),
    ...(entry.choices.length > 0 ? [`one of ${entry.choices.map(quoted).join(", ")}`] : []),
    ...(entry.default !== undefined ? [`default ${quoted(entry.default)}`] : []),
    ...(entry.repeatable === true ? ["repeatable"] : []),
    ...(entry.required === true ? ["required"] : []),
    ...(entry.hidden === true ? ["hidden from its help"] : []),
  ];
  return [
    `- ${quoted(entry.name)}${facts.length > 0 ? ` - ${facts.join("; ")}` : ""}`,
    ...(entry.help !== undefined && entry.help.trim() !== "" ? [`  - help: ${entry.help}`] : []),
    ...entry.details.map((detail) => `  - ${detail}`),
  ];
}

/**
 * A part's interface reference, as the captured project keeps it: every command with its arguments and options, every
 * route, every environment variable - exhaustive, since nobody reads it as prose, and exact, each literal as the code has it.
 */
export function renderReference(part: string, entries: InterfaceEntry[]): string {
  const of = (kind: string) => entries.filter((entry) => entry.kind === kind);
  const commands = [...new Set([...of("command").map((entry) => entry.name), ...entries.filter((entry) => entry.command !== undefined).map((entry) => entry.command!)])];
  const lines: string[] = [
    `# The interface of ${part}`,
    "",
    "Every command, argument, option, route and environment variable a user, a client or a script calls - exactly as the original defines them, taken from its code: every name, what each takes, its choices, its default and its help, word for word. What each does is in the ***plain's functional specs.",
    "",
  ];
  for (const command of commands) {
    const own = of("command").find((entry) => entry.name === command);
    const args = of("argument").filter((entry) => entry.command === command);
    const options = of("option").filter((entry) => entry.command === command);
    lines.push(`## ${quoted(command)}`, "", ...(own !== undefined ? [...entryLines(own).slice(1).map((line) => line.replace(/^ {2}- /, "")), ""] : []));
    if (args.length > 0) lines.push("### Arguments", "", ...args.flatMap(entryLines), "");
    if (options.length > 0) lines.push("### Options", "", ...options.flatMap(entryLines), "");
  }
  const loose = entries.filter((entry) => (entry.kind === "argument" || entry.kind === "option") && entry.command === undefined);
  if (loose.length > 0) lines.push("## Arguments and options", "", ...loose.flatMap(entryLines), "");
  if (of("route").length > 0) lines.push("## Routes", "", ...of("route").flatMap(entryLines), "");
  if (of("env").length > 0) lines.push("## Environment variables", "", ...of("env").flatMap(entryLines), "");
  if (of("other").length > 0) lines.push("## Other", "", ...of("other").flatMap(entryLines), "");
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Every text of a part's ***plain: its import module's, and each module's definitions, functional specs and scenarios. */
export function plainTextOf(assembly: Assembly, part: string): string {
  const shared = assembly.shared.filter((module) => module.part === part).flatMap((module) => [...module.definitions.map((definition) => definition.text), ...module.implementationReqs, ...module.testReqs]);
  const modules = assembly.modules
    .filter((module) => module.part === part)
    .flatMap((module) => [
      ...module.definitions.map((definition) => definition.text),
      ...module.features.flatMap((feature) => feature.specs.flatMap((spec) => [spec.text, ...spec.conformance.map((scenario) => scenario.text), ...spec.acceptance.map((scenario) => scenario.text)])),
    ]);
  return [...shared, ...modules].join("\n");
}

/**
 * The interface the part's ***plain names nowhere: of its reference, when its agents took one - its entries - else of
 * what the map found in its files, neither tests nor left out. What a user or a client could call in the original and
 * would not find in what is regenerated, unless the ***plain says it in other words.
 */
export function interfaceGaps(map: CodeMap, state: CaptureState, assembly: Assembly): Array<InterfaceSurface & { part: string }> {
  const leftOut = leftOutPaths(state);
  return (state.survey?.parts ?? []).flatMap((part) => {
    const text = plainTextOf(assembly, part.name);
    const { entries } = referenceOf(state, part.name);
    const surfaces = entries.length > 0 ? entries.map(entrySurface) : interfaceIn(map, part.paths, leftOut);
    return surfaces.filter((surface) => !namedIn(surface, text)).map((surface) => ({ ...surface, part: part.name }));
  });
}

/** The options a text names that the reference does not have: an interface written that the code does not define. */
export function optionsNotInReference(text: string, entries: InterfaceEntry[]): string[] {
  const known = new Set(entries.flatMap((entry) => [entry.name, ...entry.aliases]));
  const named = [...text.matchAll(/(?<![\w-])(--[a-z][\w-]*)/g)].map((match) => match[1]!);
  return [...new Set(named.filter((option) => !known.has(option)))];
}

/** Every text a captured feature gives the ***plain: its functional specs, their scenarios and its definitions. */
export function featureText(captured: CapturedFeature): string {
  return [...captured.definitions.map((definition) => definition.text), ...captured.specs.flatMap((spec) => [spec.text, ...spec.conformance.map((scenario) => scenario.text), ...spec.acceptance.map((scenario) => scenario.text)])].join("\n");
}

/** Why a piece of the interface was dropped, as a writer said it - a line of its `dropped` that names it - if one did. */
export function droppedBecause(state: CaptureState, named: Named): string | undefined {
  for (const feature of Object.values(state.features)) {
    const line = feature.captured?.dropped.find((dropped) => namedExactly(named, dropped));
    if (line !== undefined) return line;
  }
  return undefined;
}
