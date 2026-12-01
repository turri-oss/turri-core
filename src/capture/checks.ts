import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONCEPTS, extractConceptsFromSpecText } from "../plain/concepts.ts";
import { stronglyConnectedComponents } from "../plain/cycles.ts";
import { parseMarkdown, traverse } from "../plain/markdown.ts";
import { isStack, stdlibTemplates } from "../stdlib.ts";
import { covers, filesOf } from "./area.ts";
import { existsInMap, type CodeMap } from "./map.ts";
import { entrySurface, featureText, interfaceIn, namedExactly, namedIn, shownSurface } from "./interface.ts";
import type { CapturedFeature, CapturedSpec, Convention, Correction, Definition, FeatureOutline, GatheredModule, InterfaceEntry, InterfaceExclusion, InterfaceSurface, LeftOut, ModuleRewrite, SpecMerge, Survey, TrialResult } from "./state.ts";

/**
 * What the harness checks of each answer a capture agent hands over, before it is kept: what would make ***plain that
 * does not parse, a path that is not there, a feature over its budget. Each problem is said so the agent can fix it.
 */

/** The most functional specs one feature is captured in. */
export const MAX_SPECS_PER_FEATURE = 8;
/**
 * The scenarios a feature may have in all: a few, and more the more the original tests it - one for each so many lines
 * of the original's tests in its files - up to a most. Scenarios go where the original's tests are densest.
 */
export const BASE_SCENARIOS = 8;
export const TEST_LINES_PER_SCENARIO = 50;
export const MAX_SCENARIOS_PER_FEATURE = 30;

/** The longest a functional spec may be, in characters: a few short lines, never a page. */
export const MAX_SPEC_CHARS = 1500;
/** The most features one leaf is outlined into. */
export const MAX_FEATURES_PER_LEAF = 20;

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONCEPT = /^:[A-Z][+\-.0-9A-Za-z_]*:$/;

export function isKebab(id: string): boolean {
  return KEBAB.test(id);
}

/** Every concept a text uses. */
export function conceptsIn(text: string): string[] {
  return [...new Set(extractConceptsFromSpecText(text))];
}

/** What is wrong with a piece of ***plain text, as a functional spec's body or a scenario's - its lines the parser would read as something else. */
export function badLines(what: string, text: string): string[] {
  const problems: string[] = [];
  if (text.trim() === "") problems.push(`${what} is empty.`);
  if (/^#\s/m.test(text)) problems.push(`${what} has a line starting with "# ", which would start a new functional spec or scenario.`);
  if (/^\*\*\*/m.test(text)) problems.push(`${what} has a line starting with ***, which would start a section.`);
  return [...problems, ...links(what, text)];
}

/** What is wrong with a bullet: it is one line, and not empty. */
function badBullet(what: string, bullet: string): string[] {
  if (bullet.trim() === "") return [`${what} is empty.`];
  if (bullet.includes("\n")) return [`${what} is more than one line: one fact a bullet, on one line.`];
  if (bullet.startsWith("- ")) return [`${what} starts with "- ": give the bullet's text alone.`];
  return links(what, bullet);
}

/**
 * The links in a text, as Markdown reads them - `<https://...>`, `[text](target)` - each a problem: a link in ***plain
 * names a file of the project, linked to the module, and the parser refuses any other. A capture links no file.
 */
function links(what: string, text: string): string[] {
  return traverse(parseMarkdown(text), "link").map((link) => {
    const target = String(link.url ?? "");
    const start = link.position?.start.offset;
    const end = link.position?.end.offset;
    const written = start !== undefined && end !== undefined ? text.slice(start, end) : target;
    return `${what} has a link, ${written}, which ***plain refuses: its links name files of the project. Write the address as code instead: \`${target}\`.`;
  });
}

/** Concepts a text uses that are not among those it may use. */
export function undefinedConcepts(what: string, text: string, known: Set<string>): string[] {
  const missing = conceptsIn(text).filter((concept) => !known.has(concept) && !DEFAULT_CONCEPTS.has(concept));
  return missing.length === 0 ? [] : [`${what} uses ${missing.join(", ")}, which ${missing.length === 1 ? "is" : "are"} not defined: use a concept you were given, or define it.`];
}

/** What is wrong with definitions: a concept named wrong, predefined, defined twice or among those given already, or a text that does not start with it. */
export function definitionProblems(definitions: Definition[], given: Set<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const definition of definitions) {
    const concept = definition.concept;
    if (!CONCEPT.test(concept)) problems.push(`The concept "${concept}" is not a concept name: CamelCase between colons, :LikeThis:.`);
    else if (DEFAULT_CONCEPTS.has(concept)) problems.push(`${concept} is predefined: never define it.`);
    else if (given.has(concept)) problems.push(`${concept} is given already: use it, do not define it again.`);
    else if (seen.has(concept)) problems.push(`${concept} is defined twice.`);
    seen.add(concept);
    if (!definition.text.startsWith(concept)) problems.push(`The definition of ${concept} does not start with ${concept}.`);
    problems.push(...badBullet(`The definition of ${concept}`, definition.text));
  }
  return problems;
}

/**
 * Definitions that define each other round in a circle - `:Link:` uses `:LinkCode:`, whose definition uses `:Link:` -
 * which the parser refuses: one problem a circle, naming its concepts.
 */
export function definitionCycles(definitions: Definition[]): string[] {
  const defined = new Set(definitions.map((definition) => definition.concept));
  const graph = new Map<string, string[]>();
  for (const definition of definitions) {
    const used = conceptsIn(definition.text).filter((concept) => concept !== definition.concept && defined.has(concept));
    graph.set(definition.concept, [...(graph.get(definition.concept) ?? []), ...used]);
  }
  return stronglyConnectedComponents(graph)
    .filter((component) => component.size > 1)
    .map((component) => [...defined].filter((concept) => component.has(concept)))
    .map((component) => `The definitions of ${component.join(", ")} use each other in a circle, which ***plain refuses: define one without naming the other${component.length > 2 ? "s" : ""}.`);
}

function leftOutProblems(map: CodeMap, leftOut: LeftOut[], within: string[]): string[] {
  return leftOut.flatMap((item) => {
    if (!existsInMap(map, item.path)) return [`Left out ${item.path}: no such file or folder in the map.`];
    if (!within.some((path) => covers(path, item.path))) return [`Left out ${item.path}: not in your area.`];
    // The tests show what someone cared about: what scenarios are written from, never left behind.
    const files = filesOf(map, [item.path]);
    if (files.some((file) => file.kind === "test")) return [`Left out ${item.path}: it holds the original's tests, the evidence of what the software does - keep them with the code they test.`];
    return [];
  });
}

export function surveyProblems(map: CodeMap, survey: Survey): string[] {
  const problems: string[] = [];
  if (survey.parts.length === 0) problems.push("Name at least one part.");
  const stacks = new Map(stdlibTemplates().filter(isStack).map((template) => [template.name, template]));
  const names = new Set<string>();
  survey.parts.forEach((part, index) => {
    const what = `Part ${part.name || index + 1}`;
    if (!isKebab(part.name)) problems.push(`${what}: its name is not short kebab-case.`);
    if (names.has(part.name)) problems.push(`${what}: two parts have that name.`);
    names.add(part.name);
    if (part.paths.length === 0) problems.push(`${what}: name its folders and files.`);
    for (const path of part.paths) if (!existsInMap(map, path)) problems.push(`${what}: ${path} is no file or folder in the map.`);
    survey.parts.forEach((other, at) => {
      if (at <= index) return;
      for (const path of part.paths) for (const theirs of other.paths) if (covers(path, theirs) || covers(theirs, path)) problems.push(`Parts ${part.name} and ${other.name} share ${covers(path, theirs) ? theirs : path}: two parts never share a folder.`);
    });
    if (part.stdlibStack !== undefined) {
      const stack = stacks.get(part.stdlibStack);
      if (stack === undefined) problems.push(`${what}: ${part.stdlibStack} is not a stack of the standard library - name one the catalogue lists, or none.`);
      else if (part.stdlibConformance === true && stack.conformance === undefined) problems.push(`${what}: ${part.stdlibStack} has no conformance template.`);
    } else if (part.stdlibConformance === true) {
      problems.push(`${what}: stdlib_conformance needs a stdlib_stack.`);
    }
    if (part.stdlibStack === undefined && part.implementationReqs.length === 0) problems.push(`${what}: with no stdlib_stack, write its implementation_reqs - its language, framework and storage.`);
    problems.push(...conventionProblems(map, part.conventions ?? [], undefined).map((problem) => `${what}: ${problem}`));
    if (part.stdlibConformance !== true && part.testReqs.length === 0) problems.push(`${what}: with no conformance template, write its test_reqs - how its black-box tests run.`);
    const known = new Set(part.definitions.map((definition) => definition.concept));
    problems.push(...definitionProblems(part.definitions, new Set()).map((problem) => `${what}: ${problem}`));
    part.implementationReqs.forEach((req, at) => problems.push(...badBullet(`${what}: implementation req ${at + 1}`, req), ...undefinedConcepts(`${what}: implementation req ${at + 1}`, req, known)));
    part.testReqs.forEach((req, at) => problems.push(...badBullet(`${what}: test req ${at + 1}`, req), ...undefinedConcepts(`${what}: test req ${at + 1}`, req, known)));
    (part.conventions ?? []).forEach((convention, at) => problems.push(...undefinedConcepts(`${what}: convention ${at + 1}`, convention.text, known)));
    for (const definition of part.definitions) problems.push(...undefinedConcepts(`${what}: the definition of ${definition.concept}`, definition.text, known));
    problems.push(...definitionCycles(part.definitions).map((problem) => `${what}: ${problem}`));
  });
  problems.push(...leftOutProblems(map, survey.leftOut, ["."]));
  return problems;
}

/**
 * What is wrong with conventions: one more than a line or empty, one that names no file deciding it or a file not in
 * the map, one using a concept that is not given - when the concepts are given.
 */
export function conventionProblems(map: CodeMap, conventions: Convention[], known: Set<string> | undefined): string[] {
  return conventions.flatMap((convention, at) => {
    const which = `convention ${at + 1}`;
    return [
      ...badBullet(which, convention.text),
      ...(convention.where.length === 0 ? [`${which}: name in where the files whose code decides it - a convention is settled from the code that does it.`] : []),
      ...convention.where.filter((path) => !existsInMap(map, path)).map((path) => `${which}: ${path} is no file or folder in the map.`),
      ...(known !== undefined ? undefinedConcepts(which, convention.text, known) : []),
    ];
  });
}

const INTERFACE_KINDS_TAKEN = new Set(["command", "argument", "option", "route", "env", "other"]);

/**
 * A text as the reference's literals are looked for in code: string literals joined across lines, escapes and
 * whitespace collapsed, case aside - so a help text split over three Python strings is still found.
 */
function lookedFor(text: string): string {
  return text
    .replace(/(["'])\s*\+?\s*\1/g, "")
    .replace(/\\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The literals an entry claims the code has: its names, its choices, its default and the start of its help. */
function literalsOf(entry: InterfaceEntry): string[] {
  const name =
    entry.kind === "route"
      ? [entry.name.replace(/^[A-Z]+\s+/, "")]
      : entry.kind === "command"
        ? entry.name.split(/\s+/)
        : [entry.name];
  const value = entry.default?.trim();
  const help = entry.help !== undefined ? lookedFor(entry.help) : "";
  return [
    ...name,
    ...entry.aliases,
    ...entry.choices,
    ...(value !== undefined && value !== "" && !/^(none|null|undefined|nil)$/i.test(value) ? [value.replace(/^(["'`])(.*)\1$/, "$2")] : []),
    ...(help !== "" ? [help.slice(0, 60)] : []),
  ].filter((literal) => literal.trim() !== "");
}

/**
 * What is wrong with an agent's part of the interface reference - checked against the code, so nothing in it is guessed:
 * an entry with no kind or name, listed twice, whose `where` is no line of a file of the map, or one of whose literals -
 * a name, an alias, a choice, its default, its help - is not in the file it cites nor in those it names in `also`; an
 * exclusion with no why; and, of the interface the map found in the files it was given, any neither listed nor excluded.
 */
export function referenceProblems(map: CodeMap, root: string, given: string[], answer: { entries: InterfaceEntry[]; excluded: InterfaceExclusion[] }): string[] {
  const problems: string[] = [];
  const texts = new Map<string, string | undefined>();
  const read = (path: string): string | undefined => {
    if (!texts.has(path)) {
      try {
        texts.set(path, readFileSync(join(root, ...path.split("/")), "utf8"));
      } catch {
        texts.set(path, undefined);
      }
    }
    return texts.get(path);
  };
  const seen = new Set<string>();
  const commands = new Set(answer.entries.filter(entry => entry.kind === "command").map(entry => entry.name));
  answer.entries.forEach((entry, at) => {
    const what = `Entry ${at + 1}, \`${entry.name || "(no name)"}\``;
    if (!INTERFACE_KINDS_TAKEN.has(entry.kind)) problems.push(`${what}: its kind is command, argument, option, route, env or other.`);
    if (entry.name.trim() === "") problems.push(`${what}: give its name, exactly as the code has it.`);
    if (entry.command && !commands.has(entry.command)) {
      const owners = entry.command.split(/,\s*|\s+and\s+/).map(name => name.trim());
      if (owners.length > 1 && owners.every(name => commands.has(name))) problems.push(`${what}: ${entry.command} is a list of commands, not one command. Give a separate entry under each command that accepts it.`);
    }
    const key = `${entry.kind} ${entry.command ?? ""} ${entry.name}`;
    if (seen.has(key)) problems.push(`${what}: listed twice.`);
    seen.add(key);
    const cited = /^(.+):(\d+)$/.exec(entry.where.trim());
    if (cited === null) {
      problems.push(`${what}: where is path:line - the file it is defined in, relative to the codebase, and the line.`);
      return;
    }
    const [, path, line] = cited as unknown as [string, string, string];
    const text = existsInMap(map, path) ? read(path) : undefined;
    if (text === undefined) {
      problems.push(`${what}: ${path} is no file in the map.`);
      return;
    }
    if (Number(line) < 1 || Number(line) > text.split("\n").length) problems.push(`${what}: ${path} has no line ${line}.`);
    const also = entry.also.filter((other) => {
      if (existsInMap(map, other) && read(other) !== undefined) return true;
      problems.push(`${what}: ${other}, in also, is no file in the map.`);
      return false;
    });
    const code = lookedFor([text, ...also.map((other) => read(other)!)].join("\n"));
    const missing = literalsOf(entry).filter((literal) => !code.includes(lookedFor(literal)));
    if (missing.length > 0) {
      problems.push(
        `${what}: ${missing.map((literal) => `\`${literal}\``).join(", ")} ${missing.length === 1 ? "is" : "are"} not in ${path}${also.length > 0 ? " or the files in also" : ""}. ` +
          "Give each exactly as the code has it - a help text word for word - and name in also the files where one is worked out: never one the code does not have.",
      );
    }
  });
  answer.excluded.forEach((item) => {
    if (item.why.trim() === "") problems.push(`Say why \`${item.name}\` is not the software's interface.`);
  });
  // What the map found in the files given: each listed, or excluded with why - the reference is whole.
  const listed = answer.entries.map((entry) => entrySurface(entry));
  const unlisted = interfaceIn(map, given).filter(
    (surface) => !listed.some((entry) => namedIn(surface, entry.name) || namedIn(surface, `${entry.name} ${entry.path}`)) && !answer.excluded.some((item) => namedExactly(surface, item.name)),
  );
  if (unlisted.length > 0) {
    problems.push(
      `Neither listed nor excluded, of what the map found in your files: ${unlisted.slice(0, 30).map(shownSurface).join(", ")}${unlisted.length > 30 ? `, and ${unlisted.length - 30} more` : ""}. ` +
        "List each - or exclude it, by name, with why, when it is not the software's interface.",
    );
  }
  return problems;
}

/**
 * What is wrong with a feature written for the interface no feature captured: a surface it was given that it neither
 * names in its ***plain nor drops, by name, with why.
 */
export function gapProblems(captured: CapturedFeature, surfaces: InterfaceSurface[]): string[] {
  const text = featureText(captured);
  const missing = surfaces.filter((surface) => !namedIn(surface, text) && !captured.dropped.some((line) => namedExactly(surface, line)));
  return missing.length === 0
    ? []
    : [`Neither captured nor dropped: ${missing.map(shownSurface).join(", ")}. Capture each exactly, by the name the code gives it - or, when it is not the software's interface, name it in dropped with why.`];
}

/**
 * What is wrong with the interface check's corrections: one to a functional spec or a scenario that is not there, a
 * text the parser would read as something else, a link, a concept not defined, a text past twice the most a functional
 * spec may be, a correction with no why.
 */
export function correctionProblems(corrections: Correction[], specs: Map<string, CapturedSpec>, known: Set<string>): string[] {
  return corrections.flatMap((correction) => {
    const spec = specs.get(correction.funcId);
    if (spec === undefined) return [`There is no functional spec ${correction.funcId} among those you were given.`];
    const what = correction.scenarioId !== undefined ? `The correction of ${correction.funcId}'s scenario ${correction.scenarioId}` : `The correction of ${correction.funcId}`;
    const problems: string[] = [];
    if (correction.scenarioId !== undefined && ![...spec.conformance, ...spec.acceptance].some((scenario) => scenario.id === correction.scenarioId)) problems.push(`${correction.funcId} has no scenario ${correction.scenarioId}.`);
    problems.push(...badLines(what, correction.text), ...undefinedConcepts(what, correction.text, known));
    if (correction.scenarioId === undefined && correction.text.length > 2 * MAX_SPEC_CHARS) problems.push(`${what} is ${correction.text.length} characters: correct what is wrong, and leave the rest as it was.`);
    if (correction.why.trim() === "") problems.push(`${what}: say why, from the code.`);
    return problems;
  });
}

/** A module as the checks of its trials see it: its functional specs by func-id, and the concepts it may use. */
export interface CheckedModule {
  specs: Map<string, CapturedSpec>;
  known: Set<string>;
}

const TRIAL_OUTCOMES = new Set(["held", "corrected", "removed", "untried"]);

/**
 * What is wrong with what an agent found trying scenarios on the original: a scenario it was given with no result, or
 * one it was not given; an outcome it may not give; a scenario held or corrected with nothing said of what it ran; a
 * corrected text the parser would read as something else, using a concept the module does not have, or the same as
 * before; a scenario corrected, removed or left untried with no why; a functional spec's correction, as the interface
 * check's are checked; a test req that is not one line.
 */
export function trialProblems(
  answer: { results: TrialResult[]; specs: Correction[]; testReqs: string[] },
  given: Array<{ funcId: string; scenarioId: string; text: string }>,
  module: CheckedModule,
): string[] {
  const problems: string[] = [];
  const byKey = new Map(given.map((scenario) => [`${scenario.funcId}/${scenario.scenarioId}`, scenario]));
  const seen = new Set<string>();
  for (const result of answer.results) {
    const key = `${result.funcId}/${result.scenarioId}`;
    const what = `Scenario ${result.scenarioId || "(no scenario-id)"} of ${result.funcId || "(no func-id)"}`;
    const scenario = byKey.get(key);
    if (scenario === undefined) {
      problems.push(`${what} is not among those you were given: name each by its func-id and scenario-id as listed.`);
      continue;
    }
    if (seen.has(key)) problems.push(`${what} has two results: give it one.`);
    seen.add(key);
    if (!TRIAL_OUTCOMES.has(result.outcome)) {
      problems.push(`${what}: its outcome is held, corrected, removed or untried.`);
      continue;
    }
    if ((result.outcome === "held" || result.outcome === "corrected") && result.ran.trim() === "") {
      problems.push(`${what}: say in ran what you ran against the original and what it answered - a scenario holds, or is corrected, on what the original did, never on reading its code.`);
    }
    if (result.outcome === "corrected") {
      const text = result.text ?? "";
      problems.push(...badLines(`${what}'s new text`, text), ...undefinedConcepts(`${what}'s new text`, text, module.known));
      if (text.trim() === scenario.text.trim()) problems.push(`${what} is corrected to the text it had: it held.`);
    }
    if (result.outcome !== "held" && (result.why ?? "").trim() === "") problems.push(`${what}: say why it was ${result.outcome === "untried" ? "not tried" : result.outcome}.`);
  }
  const missing = given.filter((scenario) => !seen.has(`${scenario.funcId}/${scenario.scenarioId}`));
  if (missing.length > 0) {
    const names = missing.slice(0, 20).map((scenario) => `${scenario.funcId}/${scenario.scenarioId}`);
    problems.push(`Try every scenario you were given - these have no result: ${names.join(", ")}${missing.length > 20 ? `, and ${missing.length - 20} more` : ""}.`);
  }
  problems.push(...correctionProblems(answer.specs, module.specs, module.known));
  // A test req is read for every scenario of every module: one that names a scenario or a functional spec is that
  // scenario's setup, which its own text says. Only ids of more than one word are looked for - one word is prose too -
  // and only kebab-case ones, as every id was checked to be when it was written.
  const ids = [...new Set([...given.flatMap((scenario) => [scenario.funcId, scenario.scenarioId]), ...module.specs.keys()])].filter((id) => id.includes("-") && isKebab(id));
  answer.testReqs.forEach((req, at) => {
    problems.push(...badBullet(`Test req ${at + 1}`, req), ...undefinedConcepts(`Test req ${at + 1}`, req, module.known));
    const named = ids.filter((id) => new RegExp(`(^|[^A-Za-z0-9_-])${id}($|[^A-Za-z0-9_-])`).test(req));
    if (named.length > 0) {
      problems.push(
        `Test req ${at + 1} names ${named.map((id) => `\`${id}\``).join(", ")}: what some scenarios need is set up in their own text - correct each to say it. A test req is what every conformance test of the part sets up.`,
      );
    }
  });
  return problems;
}

/** What is wrong with a captured feature, against the concepts it was given and the scenarios it may have. */
export function featureProblems(captured: CapturedFeature, givenDefinitions: Definition[], scenarioLimit: number = BASE_SCENARIOS, options: { mayBeEmpty?: boolean; uncapped?: boolean } = {}): string[] {
  const given = new Set(givenDefinitions.map((definition) => definition.concept));
  const problems: string[] = [];
  if (captured.specs.length === 0 && options.mayBeEmpty !== true) problems.push("Capture the feature in at least one functional spec.");
  // The graph capture's writers are small tasks with no caps: a feature too large is split, never cut.
  if (options.uncapped === true) scenarioLimit = Number.POSITIVE_INFINITY;
  if (captured.specs.length > MAX_SPECS_PER_FEATURE && options.uncapped !== true) problems.push(`${captured.specs.length} functional specs is more than ${MAX_SPECS_PER_FEATURE}: say less of what is obvious, or merge.`);
  const scenarios = captured.specs.reduce((sum, spec) => sum + spec.conformance.length + spec.acceptance.length, 0);
  if (scenarios > scenarioLimit) problems.push(`${scenarios} scenarios is more than your ${scenarioLimit}: keep those of the functional specs the original tests most, and those that can fail silently, be read two ways, or cost dearly when wrong.`);
  problems.push(...definitionProblems(captured.definitions, given));
  const known = new Set([...given, ...captured.definitions.map((definition) => definition.concept)]);
  for (const definition of captured.definitions) problems.push(...undefinedConcepts(`The definition of ${definition.concept}`, definition.text, known));
  if (captured.definitions.length > 0) problems.push(...definitionCycles([...givenDefinitions, ...captured.definitions]));
  const ids = new Set<string>();
  for (const spec of captured.specs) {
    const what = `Functional spec ${spec.funcId || "(no func-id)"}`;
    if (!isKebab(spec.funcId)) problems.push(`${what}: its func_id is not short kebab-case.`);
    if (ids.has(spec.funcId)) problems.push(`${what}: two functional specs have that func_id.`);
    ids.add(spec.funcId);
    problems.push(...badLines(what, spec.text), ...undefinedConcepts(what, spec.text, known));
    if (spec.text.length > MAX_SPEC_CHARS && options.uncapped !== true) problems.push(`${what} is ${spec.text.length} characters, more than ${MAX_SPEC_CHARS}: cut what is obvious, move edge cases to scenarios, or split it.`);
    const scenarioIds = new Set<string>();
    for (const scenario of [...spec.conformance, ...spec.acceptance]) {
      const which = `${what}, scenario ${scenario.id || "(no scenario-id)"}`;
      if (!isKebab(scenario.id)) problems.push(`${which}: its scenario_id is not short kebab-case.`);
      if (scenarioIds.has(scenario.id)) problems.push(`${which}: two of its scenarios have that scenario_id.`);
      scenarioIds.add(scenario.id);
      problems.push(...badLines(which, scenario.text), ...undefinedConcepts(which, scenario.text, known));
    }
  }
  return problems;
}

/** What is wrong with one edit of the readability pass. */
export function editProblems(funcId: string, edited: string, original: string | undefined, known: Set<string>): string[] {
  if (original === undefined) return [`There is no functional spec ${funcId} in the module.`];
  const what = `The new text of ${funcId}`;
  const problems = [...badLines(what, edited), ...undefinedConcepts(what, edited, known)];
  if (edited.length > Math.max(original.length * 1.2, original.length + 80)) problems.push(`${what} is longer than the original: a rewrite for readability says the same in fewer words.`);
  return problems;
}

/** What does not hold in the editor's folds: a func-id the module lacks, one folded twice or into itself, a text that is no functional spec's. */
export function mergeProblems(merges: SpecMerge[], ids: Set<string>, known: Set<string>, order: Map<string, number> = new Map()): string[] {
  const problems: string[] = [];
  // Kept where everything it now says can be built: the module built last of those it folds.
  for (const merge of merges) {
    const late = merge.from.filter((id) => (order.get(id) ?? 0) > (order.get(merge.into) ?? 0));
    if (late.length > 0) problems.push(`${merge.into} is built before ${late.join(", ")}: keep the one built last - its module comes later - and fold the others into it.`);
  }
  const used = new Set<string>();
  for (const merge of merges) {
    for (const id of [merge.into, ...merge.from]) {
      if (!ids.has(id)) problems.push(`There is no functional spec ${id} in the module.`);
      else if (used.has(id)) problems.push(`${id} is in two folds: each functional spec is in one at most.`);
      used.add(id);
    }
    if (merge.from.length === 0) problems.push(`The fold into ${merge.into} folds nothing in: name what it folds in \`from\`, or leave it out.`);
    if (merge.text.trim() === "") problems.push(`Give the whole new text of ${merge.into}.`);
    problems.push(...badLines(`The new text of ${merge.into}`, merge.text), ...undefinedConcepts(`The new text of ${merge.into}`, merge.text, known));
  }
  return problems;
}

