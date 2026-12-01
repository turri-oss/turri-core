import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, REVIEW_TEXT_RULES, strings, text } from "../agents.ts";
import { stackBlock } from "../answers.ts";
import { assemble, type AssembledModule } from "../assemble.ts";
import { badLines, definitionCycles, definitionProblems, isKebab, undefinedConcepts } from "../checks.ts";
import type { CapturedSpec, CaptureState, Definition, Part } from "../state.ts";
import { submitTool } from "./agent.ts";
import { stepAgent, taskText, type FlowContext } from "./context.ts";

/**
 * Step 10 of the graph capture (docs/capture.md, "10. Editor"): once the writers are done, and before coverage asks what
 * the ***plain leaves out, one agent reads a part's ***plain whole - every module in build order, every functional spec
 * with its scenarios, the shared definitions and reqs - and hands it back as it reads best: written anew, polished,
 * merged, split, moved, reordered; catalogues into linked resources; repeats out of the reqs; concepts that are one,
 * one. It has full freedom. Code checks only what would keep the files from parsing - a func-id, a module, a concept, a
 * link - and an answer that never parses leaves the part as the writers wrote it.
 */

interface EditedSpec {
  funcId: string;
  /** Kept as the writers had it - its text and scenarios - wherever it is put now. */
  keep: boolean;
  text: string;
  conformance: Array<{ id: string; text: string }>;
  acceptance: Array<{ id: string; text: string }>;
}

export interface EditedAnswer {
  modules: Array<{ name: string; specs: EditedSpec[] }>;
  definitions?: Definition[];
  implementationReqs?: string[];
  testReqs?: string[];
  resources: Array<{ path: string; text: string }>;
  changes: string;
}

const SCENARIO = Type.Object({ scenario_id: Type.String(), text: Type.String() });

export const EDIT_TOOL = {
  name: "submit_capture_part",
  label: "Submit the part",
  description:
    "The part's ***plain as it reads best. Each module you list holds exactly the functional specs you list for it, in order; a module you leave out stays as written. " +
    "A functional spec is written whole - its text and its scenarios - or kept as written by its func-id with keep, in this module or moved to another. " +
    "definitions, implementation_reqs and test_reqs, when given, are the part's whole glossary and reqs; resources are linked files you make, `resources/<name>.md`, linked from the text as `[name](resources/<name>.md)`.",
  parameters: Type.Object({
    modules: Type.Array(
      Type.Object({
        name: Type.String({ description: "The module, by its name as listed." }),
        functional_specs: Type.Array(
          Type.Object({
            func_id: Type.String(),
            keep: Type.Optional(Type.Boolean({ description: "true: kept as written - text and scenarios - by this func-id." })),
            text: Type.Optional(Type.String()),
            conformance: Type.Optional(Type.Array(SCENARIO)),
            acceptance: Type.Optional(Type.Array(SCENARIO)),
          }),
        ),
      }),
    ),
    definitions: Type.Optional(Type.Array(Type.Object({ concept: Type.String(), text: Type.String() }), { description: "The part's whole glossary, when you change it." })),
    implementation_reqs: Type.Optional(Type.Array(Type.String(), { description: "The part's whole implementation reqs, when you change them." })),
    test_reqs: Type.Optional(Type.Array(Type.String(), { description: "The part's whole test reqs, when you change them." })),
    resources: Type.Optional(Type.Array(Type.Object({ path: Type.String(), text: Type.String() }))),
    changes: Type.String({ description: "What you changed and why, in a few lines - none when nothing." }),
  }),
  convert: (params: Record<string, unknown>): EditedAnswer => {
    const scenarios = (value: unknown) => records(value).map((item) => ({ id: text(item.scenario_id), text: text(item.text) }));
    return {
      modules: records(params.modules).map((module) => ({
        name: text(module.name),
        specs: records(module.functional_specs).map((spec) => ({ funcId: text(spec.func_id), keep: spec.keep === true, text: text(spec.text), conformance: scenarios(spec.conformance), acceptance: scenarios(spec.acceptance) })),
      })),
      ...(params.definitions !== undefined ? { definitions: records(params.definitions).map((item) => ({ concept: text(item.concept), text: text(item.text) })) } : {}),
      ...(params.implementation_reqs !== undefined ? { implementationReqs: strings(params.implementation_reqs).map((req) => req.replace(/^-\s+/, "")) } : {}),
      ...(params.test_reqs !== undefined ? { testReqs: strings(params.test_reqs).map((req) => req.replace(/^-\s+/, "")) } : {}),
      resources: records(params.resources).map((item) => ({ path: text(item.path), text: text(item.text) })),
      changes: text(params.changes),
    };
  },
};

/**
 * What would keep the edited part from parsing - never what it says: a module there is none of, a func-id twice or not
 * kebab-case, a spec kept that was never written, an empty text or a line ***plain reads as a heading, a concept no
 * definition gives, definitions in a circle, a link to a file there is none of.
 */
export function editedProblems(answer: EditedAnswer, modules: string[], written: Map<string, CapturedSpec>, glossary: Definition[], files: Set<string>): string[] {
  const problems: string[] = [];
  const definitions = answer.definitions ?? glossary;
  const known = new Set(definitions.map((definition) => definition.concept));
  if (answer.definitions !== undefined) problems.push(...definitionProblems(answer.definitions, new Set()));
  // The glossary the part ends with, given or as it was, whole: every concept its definitions use defined, none in a circle.
  problems.push(...definitionCycles(definitions));
  for (const definition of definitions) problems.push(...undefinedConcepts(`The definition of ${definition.concept}`, definition.text, known));
  const resources = new Set([...files, ...answer.resources.map((resource) => resource.path)]);
  for (const resource of answer.resources) {
    if (!/^resources\/(?!interface\/)[\w./-]+\.(md|txt|json|yaml|yml|csv)$/.test(resource.path)) problems.push(`A resource goes at \`resources/<name>.md\` (or .txt, .json, .yaml, .csv), never in resources/interface: \`${resource.path}\`.`);
    if (resource.text.trim() === "") problems.push(`The resource ${resource.path} is empty.`);
  }
  const seen = new Set<string>();
  const check = (what: string, body: string) => {
    problems.push(...badLines(what, body, resources), ...undefinedConcepts(what, body, known));
    for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) if (target!.startsWith("resources/") && !resources.has(target!)) problems.push(`${what} links \`${target}\`, which is no file of the ***plain: make it a resource, or link one there is.`);
  };
  for (const module of answer.modules) {
    if (!modules.includes(module.name)) problems.push(`There is no module ${module.name}: one of ${modules.join(", ")}.`);
    for (const spec of module.specs) {
      if (!isKebab(spec.funcId)) problems.push(`${spec.funcId} is not short kebab-case.`);
      if (seen.has(spec.funcId)) problems.push(`${spec.funcId} is used twice: a func-id is one functional spec of the part.`);
      seen.add(spec.funcId);
      if (spec.keep) {
        if (!written.has(spec.funcId)) problems.push(`${spec.funcId} is kept, but no writer wrote it: write it whole.`);
        continue;
      }
      if (spec.text.trim() === "") problems.push(`Give the text of ${spec.funcId}, or keep it.`);
      check(`The text of ${spec.funcId}`, spec.text);
      const ids = new Set<string>();
      for (const scenario of [...spec.conformance, ...spec.acceptance]) {
        if (!isKebab(scenario.id)) problems.push(`Scenario ${scenario.id} of ${spec.funcId} is not short kebab-case.`);
        if (ids.has(scenario.id)) problems.push(`Scenario ${scenario.id} of ${spec.funcId} is there twice.`);
        ids.add(scenario.id);
        if (scenario.text.trim() === "") problems.push(`Scenario ${scenario.id} of ${spec.funcId} has no text.`);
        check(`Scenario ${scenario.id} of ${spec.funcId}`, scenario.text);
      }
    }
  }
  for (const [what, list] of [["An implementation req", answer.implementationReqs], ["A test req", answer.testReqs]] as const) for (const req of list ?? []) problems.push(...undefinedConcepts(what, req, known));
  return problems;
}

/** The part as the editor reads it: its stack, glossary and reqs, then each module in order, feature by feature, every functional spec with its scenarios. */
function partView(part: Part, modules: AssembledModule[], shared: { definitions: Definition[]; implementationReqs: string[]; testReqs: string[] }, files: string[], capabilities: (key: string) => string): string[] {
  const scenarios = (spec: CapturedSpec) => [...spec.conformance.map((scenario) => `- conformance ${scenario.id}: ${scenario.text}`), ...spec.acceptance.map((scenario) => `- acceptance ${scenario.id}: ${scenario.text}`)].join("\n");
  return [
    stackBlock(part),
    `<definitions>\n${shared.definitions.map((definition) => `- ${definition.text}`).join("\n") || "None."}\n</definitions>`,
    `<implementation reqs>\n${shared.implementationReqs.map((req) => `- ${req}`).join("\n") || "None."}\n</implementation reqs>`,
    `<test reqs>\n${shared.testReqs.map((req) => `- ${req}`).join("\n") || "None."}\n</test reqs>`,
    `<linked resources there are>\n${files.map((file) => `- ${file}`).join("\n") || "None."}\n</linked resources there are>`,
    ...modules.map((module, at) =>
      [
        `<module ${at + 1} of ${modules.length}: ${module.name} - ${module.about}>`,
        ...module.features.flatMap((feature) => [
          `## feature ${feature.title}${capabilities(feature.key)}`,
          ...feature.specs.map((spec) => `# ${spec.funcId}\n${spec.text}${spec.conformance.length + spec.acceptance.length > 0 ? `\n<scenarios of ${spec.funcId}>\n${scenarios(spec)}\n</scenarios of ${spec.funcId}>` : ""}`),
        ]),
        `</module ${at + 1} of ${modules.length}: ${module.name}>`,
      ].join("\n\n"),
    ),
  ];
}

/** The editor, a part at a time; its answer, applied - what did not parse leaves the part as the writers wrote it. */
export async function editPart(context: FlowContext, state: CaptureState, part: Part, capabilities: (key: string) => string, files: string[], codeReqs: string[]): Promise<void> {
  const assembly = assemble(state, { trials: false });
  const modules = assembly.modules.filter((module) => module.part === part.name);
  const written = new Map(modules.flatMap((module) => module.features.flatMap((feature) => feature.specs.map((spec) => [spec.funcId, spec] as const))));
  if (written.size === 0) return;
  const shared = assembly.shared.find((module) => module.part === part.name);
  const view = { definitions: shared?.definitions ?? part.definitions, implementationReqs: shared?.implementationReqs ?? part.implementationReqs, testReqs: shared?.testReqs ?? part.testReqs };
  const task = taskText("writer", renderPrompt("capture/editor"), partView(part, modules, view, files, capabilities));
  const names = modules.map((module) => module.name);
  const label = `editor ${part.name}`;
  const made = await context.store.run({ step: "editor", task: label, inputs: { task }, model: context.tiers.capture }, async (meter) => {
    const submit = submitTool(EDIT_TOOL);
    const { answer } = await stepAgent(context, { label, tier: "capture", effort: "high", task, reads: false, rules: REVIEW_TEXT_RULES, tools: [submit.tool], gate: "editor" }, meter, (session) =>
      session.untilHolds("", submit, (given) => editedProblems(given, names, written, part.definitions, new Set(files))),
    );
    return { value: answer, ok: answer !== undefined };
  });
  const answer = made.value;
  if (answer === undefined || editedProblems(answer, names, written, part.definitions, new Set(files)).length > 0) {
    context.tracker.said(`the editor of ${part.name} handed back nothing that parses - left as the writers wrote it`);
    return;
  }
  const listed = new Map(answer.modules.map((module) => [module.name, module.specs]));
  const spec = (edited: EditedSpec): CapturedSpec => (edited.keep ? structuredClone(written.get(edited.funcId)!) : { funcId: edited.funcId, text: edited.text, conformance: edited.conformance, acceptance: edited.acceptance });
  (state.editedParts ??= {})[part.name] = {
    features: modules.flatMap((module) => module.features.map((feature) => feature.key)),
    modules: Object.fromEntries(modules.map((module) => [module.name, listed.has(module.name) ? listed.get(module.name)!.map(spec) : module.features.flatMap((feature) => structuredClone(feature.specs))])),
    resources: answer.resources,
    changes: answer.changes,
  };
  // The glossary and reqs, where it changed them: the part's own - what code adds to the reqs, it adds again.
  if (answer.definitions !== undefined) part.definitions = answer.definitions;
  if (answer.testReqs !== undefined) part.testReqs = answer.testReqs;
  if (answer.implementationReqs !== undefined) {
    const given = answer.implementationReqs.filter((req) => !codeReqs.includes(req));
    part.conventions = (part.conventions ?? []).filter((convention) => given.includes(convention.text));
    part.implementationReqs = given.filter((req) => !part.conventions!.some((convention) => convention.text === req));
  }
  const before = written.size;
  const after = Object.values(state.editedParts[part.name]!.modules).flat().length;
  context.tracker.said(`the editor of ${part.name}: ${before} functional specs written, ${after} after${answer.changes !== "" ? ` - ${answer.changes.split("\n")[0]}` : ""}`);
}
