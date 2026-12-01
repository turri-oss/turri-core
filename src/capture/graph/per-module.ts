import { rmSync } from "node:fs";
import { Type } from "typebox";
import { join } from "node:path";
import { renderPrompt } from "../../prompts.ts";
import { slashed } from "../../regenerate/paths.ts";
import { conformanceOf, stdlibTemplates } from "../../stdlib.ts";
import { CORRECTIONS_TOOL, EDITS_TOOL, records, REVIEW_TEXT_RULES, strings, text, TRIAL_TOOL } from "../agents.ts";
import { renderArea } from "../area.ts";
import { assemble, type AssembledModule, type Assembly } from "../assemble.ts";
import { checkedModule, readabilityContext, referenceBlock, scenariosOf, stackBlock, trialSummary } from "../answers.ts";
import { correctionProblems, editProblems, mergeProblems, trialProblems } from "../checks.ts";
import { entriesIn, interfaceConcept, interfaceIn, leftOutPaths, namedExactly, namedIn, entrySurface, optionsNotInReference, referenceOf } from "../interface.ts";
import { captureDir, type CaptureState, type Correction, type Part, type SpecMerge, type TrialBatch, type TrialOutcome } from "../state.ts";
import { copyOriginal, SCENARIOS_PER_TRIAL, trialBatches, trialTestReqs, type TrialScenario } from "../trial.ts";
import { submitTool } from "./agent.ts";
import { codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";

/**
 * Step 11 of the graph capture (docs/capture.md, "11. Per module"): what no writer can see from one feature. For each
 * module, one after another, each correcting what the one before left: readability rewrites the text without the code,
 * the interface check corrects it from the code, and the trials correct the scenarios to what the original does - each
 * sending its changes against a func-id or a scenario-id, never to a file. Every module at once.
 */

/** The most functional specs one readability pass or interface check reads. */
const SPECS_PER_PASS = 30;
/** Tool calls a trial's agent may make before it hands over: installing the original, then a few a scenario. */
const TRIAL_CALLS = 100;
/** The least a trial's turn may take: installing the original and running it takes a while. */
const TRIAL_TURN_MS = 30 * 60 * 1000;

/** The files a module's features are built in: where each behaviour it owns sits. */
export type ModulePaths = (module: AssembledModule) => string[];

export async function perModuleStep(context: FlowContext, state: CaptureState, part: (name: string) => Part, pathsOf: ModulePaths): Promise<void> {
  // The editor first, a part at a time: it folds across the part's modules, and every pass after reads the part folded.
  for (const name of [...new Set(assemble(state).modules.map((module) => module.part))]) {
    await editor(context, state, part(name)).catch((error: unknown) => context.tracker.said(`the editor of ${name} failed: ${error instanceof Error ? error.message : String(error)} - left as the writers had it`));
  }
  const { modules } = assemble(state);
  context.tracker.stage("per-module", modules.length);
  await Promise.all(
    modules.map(async (module) => {
      // Each pass improves or corrects; one that fails outright leaves the module as it was, and the next runs.
      const pass = (what: string, work: () => Promise<void>) => work().catch((error: unknown) => context.tracker.said(`${what} of ${module.name} failed: ${error instanceof Error ? error.message : String(error)} - left as it was`));
      await pass("readability", () => readability(context, state, part(module.part), module.name));
      await pass("the interface check", () => verify(context, state, part(module.part), module.name, pathsOf));
      await pass("the trials", () => trials(context, state, part(module.part), module.name));
      context.tracker.worked();
    }),
  );
}

function moduleNamed(state: CaptureState, name: string, options: { trials?: boolean } = {}): { module: AssembledModule; assembly: Assembly } {
  const assembly = assemble(state, options);
  return { module: assembly.modules.find((candidate) => candidate.name === name)!, assembly };
}

/** The editor's tool: the folds of a module's functional specs - each kept one's new text and what goes into it. */
export const MERGES_TOOL = {
  name: "submit_capture_merges",
  label: "Submit the folds",
  description: "The module's functional specs folded: each fold keeps one functional spec (into), folds others into it (from) - their scenarios moved whole - and gives the kept one's whole new text. None when no functional spec restates or splits another.",
  parameters: Type.Object({
    merges: Type.Array(
      Type.Object({
        into: Type.String({ description: "The func-id kept: the capability's own." }),
        from: Type.Array(Type.String(), { description: "The func-ids folded into it." }),
        text: Type.String({ description: "The kept functional spec's whole new text, every fact of each folded one in it, said once." }),
        why: Type.String({ description: "A line: what they restate or split." }),
      }),
    ),
  }),
  convert: (params: Record<string, unknown>): SpecMerge[] => records(params.merges).map((item) => ({ into: text(item.into), from: strings(item.from), text: text(item.text), why: text(item.why) })),
};

/**
 * The editor: an agent reads a part's ***plain, every module in build order, never the code, and folds the functional
 * specs side-by-side writers wrote of one capability - one written from two sides, one split into its cases, a helper
 * written as a capability of its own - into one each, their scenarios with them, across modules: the one kept is the
 * one built last. Before the passes that read the text, so they read it folded.
 */
async function editor(context: FlowContext, state: CaptureState, part: Part): Promise<void> {
  const assembly = assemble(state);
  const modules = assembly.modules.filter((module) => module.part === part.name);
  const specs = modules.flatMap((module) => module.features.flatMap((feature) => feature.specs));
  if (specs.length < 2) return;
  const sharedModule = assembly.shared.find((candidate) => candidate.part === part.name);
  const known = new Set([...(sharedModule?.definitions ?? []), ...modules.flatMap((module) => module.definitions)].map((definition) => definition.concept));
  const ids = new Set(specs.map((spec) => spec.funcId));
  const order = new Map(modules.flatMap((module, at) => module.features.flatMap((feature) => feature.specs.map((spec) => [spec.funcId, at] as const))));
  const task = taskText("writer", renderPrompt("capture/editor"), [
    stackBlock(part),
    `<definitions>\n${[...(sharedModule?.definitions ?? []), ...modules.flatMap((module) => module.definitions)].map((definition) => `- ${definition.text}`).join("\n") || "None."}\n</definitions>`,
    ...modules.map((module, at) => `<module ${at + 1} of ${modules.length}: ${module.name} - ${module.about}>\n${module.features.flatMap((feature) => feature.specs).map((spec) => `# ${spec.funcId}\n${spec.text}${scenariosOf(spec)}`).join("\n\n")}\n</module ${at + 1} of ${modules.length}: ${module.name}>`),
  ]);
  const label = `editor ${part.name}`;
  const made = await context.store.run({ step: "per-module", task: label, inputs: { task }, model: context.tiers.capture }, async (meter) => {
    const submit = submitTool(MERGES_TOOL);
    const { answer } = await stepAgent(context, { label, tier: "capture", effort: "high", task, reads: false, rules: REVIEW_TEXT_RULES, tools: [submit.tool], gate: "editor" }, meter, (session) =>
      session.untilHolds("", submit, (given) => mergeProblems(given, ids, known, order)),
    );
    return { value: answer ?? [], ok: answer !== undefined };
  });
  // Folds that did not hold leave the part as the writers had it: the editor is an optimiser, never a gate.
  const merges = mergeProblems(made.value, ids, known, order).length === 0 ? made.value : [];
  (state.merges ??= {})[part.name] = merges;
  if (merges.length > 0) context.tracker.said(`the editor folded ${merges.reduce((sum, merge) => sum + merge.from.length, 0)} functional specs of ${part.name} into ${merges.length}: ${merges.map((merge) => `${merge.from.join(", ")} into ${merge.into}`).join("; ")}`);
}

/** Readability: an agent reads the module's ***plain, never the code, and rewrites what reads as code or restates a default. */
async function readability(context: FlowContext, state: CaptureState, part: Part, name: string): Promise<void> {
  const { module, assembly } = moduleNamed(state, name);
  const sharedModule = assembly.shared.find((candidate) => candidate.name === module.shared)!;
  const known = new Set([...sharedModule.definitions, ...module.definitions].map((definition) => definition.concept));
  const specs = module.features.flatMap((feature) => feature.specs);
  const edits: Record<string, string> = {};
  for (let at = 0; at < specs.length; at += SPECS_PER_PASS) {
    const chunk = specs.slice(at, at + SPECS_PER_PASS);
    const originals = new Map(chunk.map((spec) => [spec.funcId, spec.text]));
    const task = taskText("writer", renderPrompt("capture/readability"), [readabilityContext(module, sharedModule.definitions, chunk, stackBlock(part))]);
    const label = `readability ${name}${specs.length > SPECS_PER_PASS ? ` ${at / SPECS_PER_PASS + 1}` : ""}`;
    const made = await context.store.run({ step: "per-module", task: label, inputs: { task }, model: context.tiers.capture }, async (meter) => {
      const submit = submitTool({ ...EDITS_TOOL, convert: (params: Record<string, unknown>) => records(params.edits).map((item) => ({ funcId: text(item.func_id), text: text(item.text) })) });
      const { answer } = await stepAgent(context, { label, tier: "capture", effort: "high", task, reads: false, rules: REVIEW_TEXT_RULES, tools: [submit.tool], gate: "readability" }, meter, (session) =>
        session.untilHolds("", submit, (given) => given.flatMap((edit) => editProblems(edit.funcId, edit.text, originals.get(edit.funcId), known))),
      );
      return { value: answer ?? [], ok: answer !== undefined };
    });
    // What did not hold is left as the writer had it: the pass is an optimiser, never a gate.
    for (const edit of made.value) if (edit.text !== originals.get(edit.funcId) && editProblems(edit.funcId, edit.text, originals.get(edit.funcId), known).length === 0) edits[edit.funcId] = edit.text;
  }
  state.edits[name] = edits;
  if (!state.edited.includes(name)) state.edited.push(name);
}

/** The interface check: every interface fact the module states, against the reference and the code that decides it. */
async function verify(context: FlowContext, state: CaptureState, part: Part, name: string, pathsOf: ModulePaths): Promise<void> {
  const { module, assembly } = moduleNamed(state, name);
  const sharedModule = assembly.shared.find((candidate) => candidate.name === module.shared)!;
  const known = new Set([...sharedModule.definitions, ...module.definitions].map((definition) => definition.concept));
  const paths = pathsOf(module);
  const reference = referenceOf(state, part.name);
  const listed = reference.entries.map(entrySurface);
  const found = interfaceIn(context.map, paths, leftOutPaths(state));
  const own = { entries: entriesIn(reference.entries, paths), unlisted: reference.entries.length === 0 ? found : found.filter((surface) => !listed.some((entry) => namedIn(surface, entry.name)) && !reference.excluded.some((item) => namedExactly(surface, item.name))) };
  const specs = module.features.flatMap((feature) => feature.specs);
  const invented = reference.entries.length > 0 ? optionsNotInReference(specs.flatMap((spec) => [spec.text, ...spec.conformance.map((scenario) => scenario.text), ...spec.acceptance.map((scenario) => scenario.text)]).join("\n"), reference.entries) : [];
  const corrections: Correction[] = [];
  for (let at = 0; at < specs.length; at += SPECS_PER_PASS) {
    const chunk = specs.slice(at, at + SPECS_PER_PASS);
    const byId = new Map(chunk.map((spec) => [spec.funcId, spec]));
    const task = taskText("writer", renderPrompt("capture/verify"), [
      codebaseBlock(context.root),
      readabilityContext(module, sharedModule.definitions, chunk, stackBlock(part)),
      referenceBlock("the interface in its code", renderPrompt("capture/capture-verify-interface", { reference: reference.entries.length > 0, concept: interfaceConcept(part.name) }), own.entries, own.unlisted),
      ...(invented.length > 0 ? [renderPrompt("capture/capture-invented-options", { options: invented.map((option) => `\`${option}\``).join(", ") })] : []),
      `<map>\n${renderArea(context.map, paths.length > 0 ? paths : part.paths, 12_000)}\n</map>`,
    ]);
    const label = `verify ${name}${specs.length > SPECS_PER_PASS ? ` ${at / SPECS_PER_PASS + 1}` : ""}`;
    const made = await context.store.run({ step: "per-module", task: label, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
      const submit = submitTool({
        ...CORRECTIONS_TOOL,
        convert: (params: Record<string, unknown>) => records(params.corrections).map((item): Correction => ({ funcId: text(item.func_id), ...(text(item.scenario_id) !== "" ? { scenarioId: text(item.scenario_id) } : {}), text: text(item.text), why: text(item.why) })),
      });
      const { answer } = await stepAgent(context, { label, tier: "capture-analysis", effort: "medium", task, reads: true, rules: REVIEW_TEXT_RULES, tools: [submit.tool], gate: "verify" }, meter, (session) =>
        session.untilHolds("", submit, (given) => correctionProblems(given, byId, known)),
      );
      return { value: answer ?? [], ok: answer !== undefined };
    });
    for (const correction of made.value) {
      const spec = byId.get(correction.funcId);
      if (spec === undefined) continue;
      const was = correction.scenarioId === undefined ? spec.text : [...spec.conformance, ...spec.acceptance].find((scenario) => scenario.id === correction.scenarioId)?.text;
      if (correction.text !== was) corrections.push(correction);
    }
  }
  (state.corrections ??= {})[name] = corrections;
  if (!(state.verified ??= []).includes(name)) state.verified.push(name);
}

/**
 * The trials: each batch of scenarios on a copy of the original of its own, all at once - an agent with a shell on it
 * runs each as its conformance test will, and corrects what the original does otherwise. The copies are removed after.
 */
async function trials(context: FlowContext, state: CaptureState, part: Part, name: string): Promise<void> {
  const { module, assembly } = moduleNamed(state, name, { trials: false });
  // A scenario recast from a test the original passes is held already: only the rest are tried.
  const recast = passedRecasts(context, part.name);
  const held = trialBatches(module, Number.POSITIVE_INFINITY).flat().filter((scenario) => recast.has(`${scenario.funcId}/${scenario.scenarioId}`));
  const tried = trialBatches(module, Number.POSITIVE_INFINITY).flat().filter((scenario) => !recast.has(`${scenario.funcId}/${scenario.scenarioId}`));
  const batches: TrialScenario[][] = [];
  for (let at = 0; at < tried.length; at += SCENARIOS_PER_TRIAL) batches.push(tried.slice(at, at + SCENARIOS_PER_TRIAL));
  const checked = checkedModule(module, assembly.shared);
  const dir = join(captureDir(context.plainDir), "trial", name);
  try {
    const results = await Promise.all(
      batches.map(async (batch, at) => {
        const key = String(at + 1);
        const home = join(dir, key);
        const original = join(home, "original");
        const label = `trial ${name}${batches.length > 1 ? ` ${key}` : ""}`;
        const task = taskText("writer", renderPrompt("capture/trial"), [trialContext(state, part, module, batch, assembly, original)]);
        const made = await context.store.run({ step: "per-module", task: label, inputs: { task: { system: task.system, first: task.first.replace(slashed(original), "<copy>") } }, model: context.tiers["capture-analysis"] }, async (meter) => {
          copyOriginal(context.map, original);
          const submit = submitTool({
            ...TRIAL_TOOL,
            convert: (params: Record<string, unknown>) => ({
              results: records(params.scenarios).map((item) => {
                const corrected = text(item.text);
                const why = text(item.why);
                return { funcId: text(item.func_id), scenarioId: text(item.scenario_id), outcome: text(item.outcome) as TrialOutcome, ran: text(item.ran), ...(corrected !== "" ? { text: corrected } : {}), ...(why !== "" ? { why } : {}) };
              }),
              specs: records(params.functional_specs).map((item): Correction => ({ funcId: text(item.func_id), text: text(item.text), why: text(item.why) })),
              testReqs: strings(params.test_reqs).map((req) => req.replace(/^-\s+/, "")),
            }),
          });
          const { answer, problems } = await stepAgent(context, { label, tier: "capture-analysis", effort: "medium", task, reads: true, rules: false, tools: [submit.tool], shell: { workdir: original, home }, turnAtLeastMs: TRIAL_TURN_MS, gate: "trials" }, meter, (session) =>
            session.untilHolds("", submit, (given) => trialProblems(given, batch, checked)),
          );
          const value: TrialBatch = answer ?? { failed: `what its agent handed over did not hold: ${problems.join(" ")}` };
          return { value, ok: answer !== undefined };
        });
        context.tracker.said("results" in made.value ? `tried ${batch.length} scenario${batch.length === 1 ? "" : "s"} of ${name} on the original: ${trialSummary(made.value.results)}` : `could not try ${label.slice("trial ".length)}'s scenarios on the original - kept as they were`);
        return [key, made.value] as const;
      }),
    );
    const passed: TrialBatch = { results: held.map((scenario) => ({ funcId: scenario.funcId, scenarioId: scenario.scenarioId, outcome: "held" as const, ran: `not tried: the original passes its test "${recast.get(`${scenario.funcId}/${scenario.scenarioId}`)}", which this scenario recasts` })), specs: [], testReqs: [] };
    (state.trials ??= {})[name] = { ...Object.fromEntries(results), ...(held.length > 0 ? { recast: passed } : {}) };
    if (!(state.tried ??= []).includes(name)) state.tried.push(name);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The scenarios of a part recast from a test the original passes, by `func-id/scenario-id`, with the test's name. */
function passedRecasts(context: FlowContext, part: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const edge of context.graph.edgesOf("from-test")) {
    const test = context.graph.node(edge.to!);
    const at = new RegExp(`^spec:${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:([^#]+)#(.+)$`).exec(edge.from);
    if (test?.passing === "yes" && at !== null) found.set(`${at[1]}/${at[2]}`, test.name ?? test.id);
  }
  return found;
}

/** What a trial's agent is given: how the tests run, the rules, the functional specs, the scenarios, its folder. */
function trialContext(state: CaptureState, part: Part, module: AssembledModule, batch: TrialScenario[], assembly: Assembly, folder: string): string {
  const sharedModule = assembly.shared.find((candidate) => candidate.name === module.shared)!;
  const conformance = part.stdlibStack !== undefined && part.stdlibConformance === true ? stdlibTemplates().find((template) => template.name === conformanceOf(part.stdlibStack!)) : undefined;
  const found = trialTestReqs(assembly.modules.filter((candidate) => candidate.part === part.name).flatMap((candidate) => Object.values(state.trials?.[candidate.name] ?? {})));
  const reqs = [...sharedModule.testReqs, ...found.filter((req) => !sharedModule.testReqs.includes(req))];
  const specs = new Map(module.features.flatMap((feature) => feature.specs).map((spec) => [spec.funcId, spec]));
  const funcIds = [...new Set(batch.map((scenario) => scenario.funcId))];
  return [
    `<part>\n${part.name} - ${part.about}\n</part>`,
    [
      "<how its conformance tests run>",
      ...(conformance !== undefined ? [`### ${conformance.name}`, conformance.text.trim(), ""] : []),
      ...(reqs.length > 0 ? ["### The part's test reqs", ...reqs.map((req) => `- ${req}`)] : conformance === undefined ? [renderPrompt("capture/capture-no-test-reqs")] : []),
      "</how its conformance tests run>",
    ].join("\n"),
    ...((part.conventions ?? []).length > 0 ? [`<conventions>\n${part.conventions!.map((convention) => `- ${convention.text}`).join("\n")}\n</conventions>`] : []),
    `<definitions>\n${[...sharedModule.definitions, ...module.definitions].map((definition) => `- ${definition.text}`).join("\n") || "None."}\n</definitions>`,
    `<functional specs of ${module.name}>\n${funcIds.map((funcId) => `# ${funcId}\n${specs.get(funcId)?.text ?? ""}`).join("\n\n")}\n</functional specs of ${module.name}>`,
    `<scenarios to try>\n${batch.map((scenario) => `### ${scenario.funcId}, scenario ${scenario.scenarioId} (${scenario.kind})\n${scenario.text}`).join("\n\n")}\n</scenarios to try>`,
    renderPrompt("capture/capture-trial-folder", { folder: slashed(folder), installed: false }),
  ].join("\n\n");
}
