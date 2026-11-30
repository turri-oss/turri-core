import { kebab } from "./area.ts";
import { definitionsOf, records, strings, text } from "./agents.ts";
import type { AssembledModule, Assembly } from "./assemble.ts";
import type { CheckedModule } from "./checks.ts";
import { shownSurface } from "./interface.ts";
import { renderPrompt } from "../prompts.ts";
import { runnerChoices } from "./runners.ts";
import { stdlibTemplates } from "../stdlib.ts";
import type { CapturedFeature, CapturedSpec, Convention, InterfaceEntry, InterfaceExclusion, InterfaceKind, InterfaceSurface, Part, TrialOutcome } from "./state.ts";

/**
 * What capture's agents hand over, as the capture keeps it, and the blocks of context they are given about a part, a
 * module or the interface. Shared by the graph capture's steps (src/capture/graph/).
 */

/** A capture that cannot start, or cannot go on: said as it is, nothing written but what was before. */
export class CaptureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptureError";
  }
}

/** The most entries or surfaces of the interface an agent is shown. */
const INTERFACE_LISTED = 200;

export function trimSlash(path: string): string {
  return path.replace(/^\.\/(?=.)/, "").replace(/\/+$/, "") || ".";
}

export function partOf(item: Record<string, unknown>): Part {
  const stack = text(item.stdlib_stack);
  return {
    name: kebab(text(item.name)) || text(item.name),
    about: text(item.about),
    paths: strings(item.paths).map(trimSlash),
    ...(stack !== "" ? { stdlibStack: stack.replace(/\.plain$/, "") } : {}),
    ...(item.stdlib_conformance === true ? { stdlibConformance: true } : {}),
    implementationReqs: strings(item.implementation_reqs).map((req) => req.replace(/^-\s+/, "")),
    conventions: conventionsOf(item.conventions),
    testReqs: strings(item.test_reqs).map((req) => req.replace(/^-\s+/, "")),
    definitions: definitionsOf(item.definitions),
    runners: runnerChoices(item.runners),
  };
}

export function capturedOf(params: Record<string, unknown>): CapturedFeature {
  const scenarios = (value: unknown) => records(value).map((item) => ({ id: text(item.scenario_id), text: text(item.text) }));
  return {
    specs: records(params.functional_specs).map((item) => ({ funcId: text(item.func_id), text: text(item.text), conformance: scenarios(item.conformance), acceptance: scenarios(item.acceptance) })),
    definitions: definitionsOf(params.definitions),
    assumptions: strings(params.assumptions),
    uncertain: strings(params.uncertain),
    dropped: strings(params.dropped),
  };
}

/**
 * The interface among some files, for an agent: the reference's entries - each with every name, what it takes, its
 * choices and its default, and where - and, after them, what the map found there that the reference does not list.
 */
export function referenceBlock(tag: string, lead: string, entries: InterfaceEntry[], unlisted: InterfaceSurface[]): string {
  if (entries.length === 0 && unlisted.length === 0) return renderPrompt("capture/capture-none-found", { tag, reference: true });
  const line = (entry: InterfaceEntry) => {
    const facts = [
      ...(entry.aliases.length > 0 ? [`also ${entry.aliases.map((alias) => `\`${alias}\``).join(", ")}`] : []),
      ...(entry.takes !== undefined ? [`takes \`${entry.takes}\``] : []),
      ...(entry.choices.length > 0 ? [`one of ${entry.choices.map((choice) => `\`${choice}\``).join(", ")}`] : []),
      ...(entry.default !== undefined ? [`default \`${entry.default}\``] : []),
      ...(entry.hidden === true ? ["hidden"] : []),
    ];
    return `- ${entry.kind}${entry.command !== undefined ? ` of \`${entry.command}\`` : ""} \`${entry.name}\`${facts.length > 0 ? ` - ${facts.join("; ")}` : ""} (${entry.where})`;
  };
  const shown = entries.slice(0, INTERFACE_LISTED).map(line);
  const more = entries.length > INTERFACE_LISTED ? [`and ${entries.length - INTERFACE_LISTED} more - the reference lists them all`] : [];
  const others =
    unlisted.length > 0
      ? [entries.length > 0 ? renderPrompt("capture/capture-reference-unlisted") : "", ...unlisted.slice(0, INTERFACE_LISTED).map((surface) => `- ${shownSurface(surface)}`)].filter((text) => text !== "")
      : [];
  return [`<${tag}>`, lead, ...shown, ...more, ...others, `</${tag}>`].join("\n");
}

/** An agent's part of the interface reference, as it handed it over. */
export function referenceAnswerOf(params: Record<string, unknown>): { entries: InterfaceEntry[]; excluded: InterfaceExclusion[] } {
  const given = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
  return {
    entries: records(params.entries).map((item): InterfaceEntry => {
      const command = given(item.command);
      const takes = given(item.takes);
      const value = typeof item.default === "string" && item.default.trim() !== "" ? item.default.trim() : undefined;
      const help = typeof item.help === "string" && item.help.trim() !== "" ? item.help : undefined;
      return {
        kind: text(item.kind) as InterfaceKind,
        name: text(item.name),
        aliases: strings(item.aliases),
        ...(command !== undefined ? { command } : {}),
        ...(takes !== undefined ? { takes } : {}),
        choices: strings(item.choices),
        ...(value !== undefined ? { default: value } : {}),
        ...(item.repeatable === true ? { repeatable: true } : {}),
        ...(item.required === true ? { required: true } : {}),
        ...(item.hidden === true ? { hidden: true } : {}),
        ...(help !== undefined ? { help } : {}),
        details: strings(item.details),
        where: text(item.where),
        // A file, never its lines: `cli.py:31-32` names `cli.py`.
        also: strings(item.also).map((path) => trimSlash(path.replace(/:\d+(-\d+)?$/, ""))),
      };
    }),
    excluded: records(params.excluded).map((item) => ({ name: text(item.name), path: trimSlash(text(item.path)), why: text(item.why) })),
  };
}

/** Conventions as an agent handed them over: each a line, and the files that decide it. */
export function conventionsOf(value: unknown): Convention[] {
  return records(value).map((convention) => ({ text: text(convention.text).replace(/^-\s+/, ""), where: strings(convention.where).map(trimSlash) }));
}

/** A module as its order's and its trials' checks see it: its functional specs by func-id, and the concepts it may use. */
export function checkedModule(module: AssembledModule, shared: Assembly["shared"]): CheckedModule {
  const sharedModule = shared.find((candidate) => candidate.name === module.shared);
  return {
    specs: new Map(module.features.flatMap((feature) => feature.specs).map((spec) => [spec.funcId, spec])),
    known: new Set([...(sharedModule?.definitions ?? []), ...module.definitions].map((definition) => definition.concept)),
  };
}

/** What trying some scenarios on the original found, in a line: `22 held, 2 corrected, 1 removed`. */
export function trialSummary(results: Array<{ outcome: TrialOutcome }>): string {
  const outcomes: Array<[TrialOutcome, string]> = [
    ["held", "held"],
    ["corrected", "corrected"],
    ["removed", "removed"],
    ["untried", "not tried"],
  ];
  return outcomes
    .map(([outcome, said]) => [results.filter((result) => result.outcome === outcome).length, said] as const)
    .filter(([count]) => count > 0)
    .map(([count, said]) => `${count} ${said}`)
    .join(", ");
}

export function readabilityContext(module: AssembledModule, shared: Array<{ text: string }>, specs: AssembledModule["features"][number]["specs"], stack: string): string {
  return [
    stack,
    `<definitions>\n${[...shared, ...module.definitions].map((definition) => `- ${definition.text}`).join("\n") || "None."}\n</definitions>`,
    `<functional specs of ${module.name}>\n${specs.map((spec) => `# ${spec.funcId}\n${spec.text}${scenariosOf(spec)}`).join("\n\n")}\n</functional specs of ${module.name}>`,
  ].join("\n\n");
}

/** A functional spec's scenarios, under it, for the readability pass: what they pin, its text need not say. */
export function scenariosOf(spec: CapturedSpec): string {
  const lines = [...spec.conformance.map((scenario) => `- conformance ${scenario.id}: ${scenario.text}`), ...spec.acceptance.map((scenario) => `- acceptance ${scenario.id}: ${scenario.text}`)];
  return lines.length === 0 ? "" : `\n<scenarios of ${spec.funcId}>\n${lines.join("\n")}\n</scenarios of ${spec.funcId}>`;
}

/**
 * What a part is built on, as a writer is told it: the standard library's templates it imports - the stack, its kind's
 * common one, its language's - in full, and its own implementation reqs. All of it is the default: what the code does
 * because of it is never restated.
 */
export function stackBlock(part: Part): string {
  const templates = new Map(stdlibTemplates().map((template) => [template.name, template]));
  const imported: string[] = [];
  const visit = (name: string) => {
    const template = templates.get(name);
    if (template === undefined || imported.includes(name) || name.includes("/conformance/")) return;
    for (const below of template.imports) visit(below);
    imported.push(name);
  };
  if (part.stdlibStack !== undefined) visit(part.stdlibStack);
  return renderPrompt("capture/capture-stack", {
    anyImported: imported.length > 0,
    templates: imported.map((name) => `### ${name}\n${templates.get(name)!.text}\n`).join("\n"),
    anyReqs: part.implementationReqs.length > 0,
    reqs: part.implementationReqs.map((req) => `- ${req}`).join("\n"),
    anyConventions: (part.conventions ?? []).length > 0,
    conventions: (part.conventions ?? []).map((convention) => `- ${convention.text}`).join("\n"),
  });
}
