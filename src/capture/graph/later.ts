import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { text } from "../agents.ts";
import { covers, kebab } from "../area.ts";
import { featureKey } from "../assemble.ts";
import { CaptureError } from "../answers.ts";
import type { CaptureResult } from "../capture.ts";
import { interfaceConcept, interfaceDefinition, modulesReq, publicModules, referenceFiles, referenceOf, referenceText } from "../interface.ts";
import { pythonInterface } from "../python-interface.ts";
import { typescriptInterface } from "../typescript-interface.ts";
import type { CaptureState, FeatureOutline, InterfaceEntry, Part } from "../state.ts";
import { submitTool } from "./agent.ts";
import { redoCard } from "./build-graph.ts";
import type { Card, CardIndex } from "./cards.ts";
import { stepAgent, taskText, type FlowContext } from "./context.ts";
import { coverage, coverageLines } from "./coverage.ts";
import { evidenceOfChunk, suiteStep } from "./evidence.ts";
import { applyOp, exposedInstances, featureEdges, featureFragment, featureOps, ownedBy, proposeFeatures } from "./features.ts";
import { filesStep } from "./files.ts";
import type { FlowOptions, FlowStep } from "./flow.ts";
import { edgeId, invariants, type Fragment, type Graph, type GraphEdge, type GraphNode } from "./graph.ts";
import { entryId, interfaceFragment, interfaceStep, testNamedInterface, type TakenBatch } from "./interface-step.ts";
import { moduleFragment, modulesStep, type ModulePlan } from "./modules.ts";
import { capabilitiesOf, shapeStep, type ShapeConcepts } from "./shape.ts";
import { editPart } from "./edit.ts";
import { overviewStep, relabelCarries, type Overview } from "./overview.ts";
import { perModuleStep } from "./per-module.ts";
import type { Chunk, Sorted } from "./sort.ts";
import { checkpoint, resolveNeeds, signalsA, signalsB, signalsModules, type StewardEnv, type StewardLine } from "./steward.ts";
import { stateKey, WriterShared, writeFeature, type WriterInput, type WriterModule, type WrittenFeature } from "./writers.ts";
import { CAPTURE_STAGES } from "../progress.ts";

/** Whether a run told to stop after `until` gets as far as `step`. */
function reaches(until: FlowStep | undefined, step: FlowStep): boolean {
  return until === undefined || CAPTURE_STAGES.indexOf(until) >= CAPTURE_STAGES.indexOf(step);
}

/**
 * Steps 4 to 12 of the graph capture, each started as soon as its inputs exist: the overview's tree and the interface
 * beside the cards; the checkpoints, the features and the writers on the longest chain; the modules and the tests and
 * docs beside the writers; coverage, each module, and the files at the end.
 */

export interface LaterResult {
  result: CaptureResult;
}

type Ended = (step: FlowStep, check?: "cards" | "edges" | "overview" | "features") => boolean;

const EARLY: FlowStep[] = ["sort", "cards", "edges"];

/**
 * Past this many behaviours, a feature's writers are sub-writers, a group of its behaviours each: a writer's time grows
 * with its behaviours, and one of 17 took seven minutes on plain-parser, on the longest chain.
 */
const SUB_WRITER_BEHAVIOURS = 8;

/** A feature's behaviours in groups of about `size`, a file's kept together where it fits, in file and line order. */
export function behaviourGroups(graph: Graph, behaviours: string[], size: number): string[][] {
  const sorted = [...behaviours].sort((a, b) => {
    const x = graph.node(a)?.evidence;
    const y = graph.node(b)?.evidence;
    return (x?.path ?? "").localeCompare(y?.path ?? "") || (x?.line ?? 0) - (y?.line ?? 0);
  });
  const groups: string[][] = [];
  let open: string[] = [];
  let path: string | undefined;
  for (const id of sorted) {
    const here = graph.node(id)?.evidence?.path;
    if (open.length >= size || (open.length >= size / 2 && here !== path)) {
      groups.push(open);
      open = [];
    }
    open.push(id);
    path = here;
  }
  if (open.length > 0) groups.push(open);
  return groups;
}

export function laterSteps(context: FlowContext, options: FlowOptions, sorted: { sorted: Sorted; chunks: Chunk[]; carried: string[] }, hooks: { ended: Ended }): { published: (card: Card) => void; run: (built: { cards: Card[]; index: CardIndex }) => Promise<{ stopped: FlowStep } | LaterResult> } {
  const sources = sorted.chunks.filter((chunk) => chunk.type === "source");
  const deferred = new Map(sources.map((chunk) => {
    let resolve: (card: Card) => void = () => {};
    const promise = new Promise<Card>((done) => (resolve = done));
    return [chunk.id, { promise, resolve }] as const;
  }));
  const allCards = Promise.all([...deferred.values()].map((item) => item.promise));
  const early = options.until !== undefined && EARLY.includes(options.until);
  // The tree waits only for its groups' cards; the interface starts from the map at once.
  const overview = early ? undefined : overviewStep(context, [...deferred.values()].map((item) => item.promise), sorted.sorted);
  const taken = early ? undefined : interfaceStep(context, sorted.sorted, sorted.chunks, allCards);
  // Keep a failure from surfacing as unhandled before the chain awaits it.
  overview?.catch(() => {});
  taken?.catch(() => {});
  return {
    published: (card) => deferred.get(card.chunk)?.resolve(card),
    run: async (built) => runLater(context, options, sorted, built, overview!, taken!, hooks.ended),
  };
}

async function runLater(
  context: FlowContext,
  options: FlowOptions,
  sorted: { sorted: Sorted; chunks: Chunk[]; carried: string[] },
  built: { cards: Card[]; index: CardIndex },
  overviewing: Promise<{ overview?: Overview; problems: string[] }>,
  taking: Promise<TakenBatch[]>,
  ended: Ended,
): Promise<{ stopped: FlowStep } | LaterResult> {
  const { state } = options;
  const graph = context.graph;
  const behaviourIds = new Set(graph.all("behaviour").map((node) => node.id));
  // Step 8 reads the tests and docs beside the overview, the interface and the features: its agents need only the cards.
  const evidence = Promise.all(
    sorted.chunks
      .filter((chunk) => chunk.type !== "source")
      .map((chunk) => evidenceOfChunk(context, chunk, built.index, behaviourIds).catch((error: unknown) => (failed(context, `tests and docs of ${chunk.id}`, error), { tests: [], docs: [] }))),
  );
  evidence.catch(() => {});
  // Whether the original passes its own tests, as soon as they are linked: a scenario recast from a passing test needs no
  // trial. It runs beside the overview, the features and the writers, off the longest chain.
  const suite = options.until !== undefined && options.until !== "per-module" && options.until !== "files" ? Promise.resolve(0) : evidence.then(() => suiteStep(context));
  suite.catch(() => {});

  // Step 4.
  const { overview, problems } = await overviewing;
  if (overview === undefined) throw new CaptureError(`The overview of the codebase did not hold, so nothing could be captured:\n- ${problems.join("\n- ")}`);
  const leftOut = [...(state.survey?.leftOut ?? []), ...overview.survey.leftOut];
  state.survey = { ...overview.survey, leftOut };
  const parts = state.survey.parts;
  const partOfPath = (path: string) => parts.find((part) => part.paths.some((root) => covers(root, path)))?.name ?? parts[0]?.name;
  const part = (name: string) => parts.find((candidate) => candidate.name === name)!;
  for (const each of parts) state.areas[each.name] = { id: each.name, name: each.name, about: each.about, paths: each.paths, part: each.name, features: [] };
  graph.apply({ edges: relabelCarries(graph, overview.glossary) });
  if (ended("overview", "overview")) return { stopped: "overview" };

  // Step 5.
  const batches = await taking;
  for (const batch of batches) {
    const owner = partOfPath(batch.files[0] ?? "") ?? parts[0]!.name;
    ((state.interfaces ??= {})[owner] ??= {})[batch.key] = batch.batch;
  }
  for (const each of parts) {
    // The library's public interface, by an extractor where its language has one: Python's syntax, a package's exports.
    const api = pythonInterface(context.map, each.paths) ?? (parts.length === 1 ? typescriptInterface(context.map) : undefined);
    if (api) (state.pythonInterfaces ??= {})[each.name] = api;
    const concept = interfaceConcept(each.name);
    if ((api || referenceOf(state, each.name).entries.length > 0) && !each.definitions.some((definition) => definition.concept === concept)) each.definitions.push({ concept, text: interfaceDefinition(each.name) });
  }
  state.interfaceTaken = parts.map((each) => each.name);
  graph.apply(interfaceFragment(batches, built.cards, partOfPath, graph.nodes));
  // A library's public functions are its interface too: each export the cards name is an entry, as they say it.
  graph.apply(exportEntries(built.cards, graph));
  // The names the original's tests use that no entry has: taken as soon as the tests are linked, beside the steward and
  // the features, for coverage to hold the ***plain to - off the longest chain, which it was beside the writers alone.
  const testNamed: Promise<TakenBatch[]> = reaches(options.until, "writers")
    ? evidence.then((linked) => testNamedInterface(context, sorted.sorted, linked.flatMap((answer) => answer.tests.flatMap((test) => test.interface)), batches))
    : Promise.resolve([]);
  testNamed.catch(() => {});
  if (ended("interface")) return { stopped: "interface" };

  // Checkpoint A: the graph and the overview's root.
  const steward: StewardLine[] = [];
  const modulePlans = new Map<string, ModulePlan[]>();
  const env: StewardEnv = {
    index: built.index,
    redoCard: async (chunk, note) => {
      const found = sorted.chunks.find((candidate) => candidate.id === chunk);
      if (found !== undefined) await redoCard(context, found, note);
    },
    resort: (folder, fate, why) => {
      for (const path of [...(state.carried ?? [])].filter((candidate) => covers(folder, candidate))) {
        state.carried = (state.carried ?? []).filter((candidate) => candidate !== path);
        const copied = join(context.plainDir, "assets", ...path.split("/"));
        if (existsSync(copied)) rmSync(copied, { force: true });
        const node = graph.node(`file:${path}`);
        if (node !== undefined) graph.apply({ nodes: [{ ...node, fate, fate_why: `the steward: ${why}` }], ops: [{ op: "fate", by: "steward", why, path }] });
      }
    },
    splitConcept: (concept, groups) => {
      const node = graph.node(concept);
      if (node === undefined || node.part === undefined) return;
      const owner = part(node.part);
      owner.definitions = owner.definitions.filter((definition) => definition.concept !== node.name);
      graph.apply({ nodes: [{ ...node, status: "removed", why: "split by the steward", split_into: groups.map((group) => group.name) }] });
      for (const group of groups) {
        const name = /^:.*:$/.test(group.name) ? group.name : `:${group.name.replace(/[^A-Za-z0-9]/g, "")}:`;
        owner.definitions.push({ concept: name, text: group.about.startsWith(name) ? group.about : `${name} ${group.about}` });
        const id = `concept:${owner.name}:${name}`;
        graph.apply({ nodes: [{ id, kind: "concept", made_by: "steward", status: "active", name, part: owner.name, definition: group.about, merged_from: [node.name ?? ""] }], edges: group.members.map((chunk) => ({ id: edgeId("about", chunk, id), from: chunk, to: id, kind: "about" as const, made_by: "steward", status: "active" as const })) });
      }
    },
    changeRule: (rule, fix) => {
      const node = graph.node(rule);
      if (node === undefined) return;
      const owner = parts.find((candidate) => candidate.name === node.part);
      if (fix.fix === "drop-rule") {
        graph.apply({ nodes: [{ ...node, status: "removed", why: `dropped by the steward: ${fix.why}` }] });
        if (owner !== undefined) owner.conventions = (owner.conventions ?? []).filter((convention) => convention.text !== node.text);
      } else graph.apply({ nodes: [{ ...node, scope: fix.about ?? fix.name ?? node.scope, why: `narrowed by the steward: ${fix.why}` }] });
    },
    splitModule: (module, groups) => {
      for (const [name, plan] of modulePlans) {
        const at = plan.findIndex((candidate) => `module:${candidate.name}` === module);
        if (at === -1) continue;
        plan.splice(at, 1, ...groups.map((group) => ({ name: kebab(group.name), concern: group.about, features: group.members })));
        modulePlans.set(name, plan);
      }
    },
  };
  steward.push(...(await checkpoint(context, "A", () => signalsA(graph, state.carried ?? []), env)));
  if (ended("checkpoint-a")) return { stopped: "checkpoint-a" };

  // Step 6: the features, by code; the unclear groups to a small agent each.
  graph.apply(exposedInstances(graph));
  graph.apply(featureFragment(graph, proposeFeatures(graph), "code"));
  await unclearGroups(context);
  graph.apply({ edges: featureEdges(graph) });
  const broken = invariants(graph, { owners: true });
  if (broken.length > 0) context.tracker.said(`invariants after the features: ${broken.slice(0, 5).join("; ")}`);
  if (ended("features", "features")) return { stopped: "features" };

  // Step 7b: the shaper molds the graph - one feature per capability, nothing said twice - before anything is decided
  // from it: the steward's checks, the modules, the writers.
  // An optimiser, never a gate: a shaper that failed leaves the graph as code formed it.
  const shaped = await shapeStep(context, shapeConcepts(graph, parts), parts.flatMap((each) => each.definitions.map((definition) => definition.text))).catch((error: unknown) => {
    context.tracker.said(`the shaper failed: ${error instanceof Error ? error.message : String(error)} - the graph is left as code formed it`);
    return { applied: 0, refused: [] as string[], held: undefined as boolean | undefined };
  });
  if (shaped.held === false) context.tracker.said("the shaper's answer did not hold - the graph is left as code formed it");
  if (shaped.applied > 0 || shaped.refused.length > 0) {
    context.tracker.said(`the shaper applied ${shaped.applied} operation${shaped.applied === 1 ? "" : "s"}${shaped.refused.length > 0 ? `; refused, as they would break the graph: ${shaped.refused.slice(0, 3).join(" | ")}` : ""}`);
  }
  graph.apply({ edges: featureEdges(graph) });
  if (ended("shape")) return { stopped: "shape" };

  // Checkpoint B: the features, before any writer.
  steward.push(...(await checkpoint(context, "B", () => signalsB(graph), env)));
  graph.apply({ edges: featureEdges(graph) });
  if (ended("checkpoint-b")) return { stopped: "checkpoint-b" };

  // Which part each feature is of: where most of its behaviours are.
  const featureParts = new Map(
    graph.all("feature").map((feature) => {
      const counts = new Map<string, number>();
      for (const id of ownedBy(graph, feature.id)) {
        const path = graph.node(id)?.evidence?.path;
        const owner = path !== undefined ? partOfPath(path) : undefined;
        if (owner !== undefined) counts.set(owner, (counts.get(owner) ?? 0) + 1);
      }
      return [feature.id, [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? parts[0]!.name] as const;
    }),
  );

  // Step 7, before the writers: concerns by agents, the order by code; a module too large split as soon as it is known.
  // Each writer is told its module and what the modules before it build: a module is built and conformance tested
  // before any after it, so its scenarios use only what it and those before it build.
  const modules = (async () => {
    for (const each of parts) {
      const plan = await modulesStep(context, each.name, graph.all("feature").filter((feature) => featureParts.get(feature.id) === each.name).map((feature) => feature.id));
      modulePlans.set(each.name, plan);
    }
    graph.apply(moduleFragment([...modulePlans.values()].flat(), "task:modules"));
    steward.push(...(await checkpoint(context, "B", () => signalsModules(graph), env)));
  })();
  if (options.until === "modules") {
    await modules;
    ended("modules");
    return { stopped: "modules" };
  }

  // Step 8 done: the writers need each feature's tests, and their modules.
  await evidence;
  if (ended("tests")) return { stopped: "tests" };
  await modules;

  // Step 9: one writer per feature, all at once.
  context.tracker.counted({ formed: graph.all("feature").length, written: 0 });
  const shared = new WriterShared();
  // The library's import paths, each by where it is defined: two names of one operation are one concept.
  for (const entry of graph.all("entry").filter((candidate) => candidate.type === "export")) for (const path of [entry.name!, ...(entry.aliases ?? [])]) shared.importPaths.set(path, entry.name!);
  for (const each of parts) shared.glossary.set(each.name, [...each.definitions]);
  const entries = new Map<string, InterfaceEntry>();
  for (const each of parts) for (const entry of referenceOf(state, each.name).entries) entries.set(entryId(entry), entry);
  const keyOf = new Map<string, string>();
  const writeOne = async (feature: string, input: Omit<WriterInput, "part" | "feature">, label?: string) => {
    const owner = part(featureParts.get(feature) ?? parts[0]!.name);
    // A writer that failed outright leaves its feature uncaptured: the report says so, and the capture goes on.
    const result: { written?: WrittenFeature; fragment: Fragment } = await writeFeature(context, built.index, shared, { part: owner, feature, ...input }, label).catch((error: unknown) => (failed(context, `the writer of ${feature}`, error), { fragment: {} as Fragment }));
    graph.apply(result.fragment);
    const node = graph.node(feature)!;
    const key = stateKey(owner.name, feature);
    keyOf.set(key, feature);
    const paths = [...new Set([...input.behaviours, ...ownedBy(graph, feature)].map((id) => graph.node(id)?.evidence?.path).filter((path): path is string => path !== undefined))];
    const outline: FeatureOutline = { name: key.slice(key.indexOf("#") + 1), title: node.name ?? key, about: node.about ?? "", paths: paths.length > 0 ? paths : owner.paths };
    state.areas[owner.name]!.features = [...(state.areas[owner.name]!.features ?? []).filter((candidate) => candidate.name !== outline.name), outline];
    state.features[key] = result.written !== undefined ? { key, captured: result.written.captured } : { key, failed: "what its writer handed over did not hold" };
    context.tracker.counted({ formed: graph.all("feature").length, written: Object.keys(state.features).length });
  };
  // A feature too large for one writer: a sub-writer a group of its behaviours, each group the behaviours of a file or
  // a few - the records put together as the feature's.
  const writeSplit = async (feature: string, input: Omit<WriterInput, "part" | "feature">) => {
    const owner = part(featureParts.get(feature) ?? parts[0]!.name);
    const groups = behaviourGroups(graph, input.behaviours, SUB_WRITER_BEHAVIOURS);
    const results = await Promise.all(groups.map((group, at) => writeFeatureSafely(context, built.index, shared, { part: owner, feature, ...input, behaviours: group, entries: input.entries.filter((entry) => group.some((id) => graph.node(id)?.evidence?.path === entry.where.replace(/:\d+$/, ""))) }, `writer ${feature.replace(/^feature:/, "")} ${at + 1} of ${groups.length}`)));
    for (const result of results) graph.apply(result.fragment);
    const written = results.map((result) => result.written).filter((item): item is NonNullable<typeof item> => item !== undefined);
    const key = stateKey(owner.name, feature);
    keyOf.set(key, feature);
    const node = graph.node(feature)!;
    const paths = [...new Set(input.behaviours.map((id) => graph.node(id)?.evidence?.path).filter((path): path is string => path !== undefined))];
    const outline: FeatureOutline = { name: key.slice(key.indexOf("#") + 1), title: node.name ?? key, about: node.about ?? "", paths };
    state.areas[owner.name]!.features = [...(state.areas[owner.name]!.features ?? []).filter((candidate) => candidate.name !== outline.name), outline];
    state.features[key] =
      written.length > 0
        ? { key, captured: { specs: written.flatMap((item) => item.captured.specs), definitions: [], assumptions: written.flatMap((item) => item.captured.assumptions), uncertain: written.flatMap((item) => item.captured.uncertain), dropped: written.flatMap((item) => item.captured.dropped) } }
        : { key, failed: "what its sub-writers handed over did not hold" };
    context.tracker.counted({ formed: graph.all("feature").length, written: Object.keys(state.features).length });
  };
  function writeFeatureSafely(...args: Parameters<typeof writeFeature>): Promise<Awaited<ReturnType<typeof writeFeature>>> {
    return writeFeature(...args).catch((error: unknown) => (failed(context, args[4] ?? `a writer of ${args[3].feature}`, error), { fragment: {} as Fragment }));
  }
  const entriesOf = (feature: string, behaviours: string[]) => {
    const seeded = graph.into(feature, "seeds").map((edge) => entries.get(edge.from)).filter((entry): entry is InterfaceEntry => entry !== undefined);
    const files = new Set(behaviours.map((id) => graph.node(id)?.evidence?.path));
    const near = [...entries.values()].filter((entry) => files.has(entry.where.replace(/:\d+$/, "")) && !seeded.includes(entry));
    return [...seeded, ...near];
  };
  await Promise.all(
    graph
      .all("feature")
      .filter((feature) => ownedBy(graph, feature.id).length > 0 || graph.into(feature.id, "seeds").length > 0)
      .map((feature) => {
        const behaviours = ownedBy(graph, feature.id);
        const api = state.pythonInterfaces?.[featureParts.get(feature.id) ?? ""];
        const module = writerModule(graph, modulePlans.get(featureParts.get(feature.id) ?? "") ?? [], feature.id);
        const input = { behaviours, entries: entriesOf(feature.id, behaviours), ...(api !== undefined ? { pythonApi: api } : {}), ...(module !== undefined ? { module } : {}) };
        return behaviours.length > SUB_WRITER_BEHAVIOURS ? writeSplit(feature.id, input) : writeOne(feature.id, input);
      }),
  );
  if (ended("writers")) return { stopped: "writers" };

  // What the tests named that no entry had, now in the reference: coverage holds the ***plain to it too.
  for (const batch of await testNamed) {
    const owner = partOfPath(batch.files[0] ?? "") ?? parts[0]!.name;
    ((state.interfaces ??= {})[owner] ??= {})[batch.key] = batch.batch;
  }

  // Step 10: coverage, by code; gap writers for what no feature holds.
  const placeModules = () => {
    for (const each of parts) {
      const plan = modulePlans.get(each.name) ?? [];
      (state.gathered ??= {})[each.name] = { modules: plan.map((module) => ({ name: module.name, about: module.concern, features: module.features.map((feature) => stateKey(each.name, feature)), needs: [] })), rewrites: [] };
    }
  };
  placeModules();
  // The concepts the writers proposed, for every module of their part: the editor reads them in the glossary.
  for (const proposal of shared.proposed) {
    const owner = part(proposal.part);
    if (!owner.definitions.some((definition) => definition.concept === proposal.definition.concept)) owner.definitions.push(proposal.definition);
  }

  // Step 10b: the editor - the part's ***plain read whole and handed back as it reads best - before coverage asks what it
  // leaves out. An optimiser, never a gate: an editor that failed leaves the part as the writers wrote it.
  for (const each of parts) {
    const api = state.pythonInterfaces?.[each.name];
    const files = referenceFiles(each.name, referenceText(each.name, referenceOf(state, each.name).entries, api)).map(([path]) => path);
    const codeReqs = publicModules(api).length > 0 ? [modulesReq(each.name, publicModules(api))] : [];
    await editPart(context, state, each, (key) => capabilitiesLine(graph, keyOf.get(key)), files, codeReqs).catch((error: unknown) => context.tracker.said(`the editor of ${each.name} failed: ${error instanceof Error ? error.message : String(error)} - left as the writers wrote it`));
  }
  if (ended("editor")) return { stopped: "editor" };

  const found = coverage(graph, state, context.map);
  const gaps: Array<Promise<void>> = [];
  const uncaptured = found.uncaptured.filter((id) => graph.node(id)?.visible === "user");
  if (uncaptured.length > 0) {
    for (const each of parts) {
      const mine = uncaptured.filter((id) => partOfPath(graph.node(id)?.evidence?.path ?? "") === each.name);
      for (let at = 0; at < mine.length; at += 30) {
        const group = mine.slice(at, at + 30);
        const name = `gaps-${each.name}-${at / 30 + 1}`;
        applyOp(graph, featureOps.create(graph, name, "what coverage found no feature captured", group, "coverage", "captured by no functional spec"));
        featureParts.set(`feature:${kebab(name)}`, each.name);
        gaps.push(writeOne(`feature:${kebab(name)}`, { behaviours: group, entries: [] }, `gap writer ${name}`));
      }
    }
  }
  for (const each of parts) {
    const surfaces = found.interface.filter((surface) => surface.part === each.name);
    for (let at = 0; at < surfaces.length; at += 30) {
      const group = surfaces.slice(at, at + 30);
      const name = `interface-${each.name}-${at / 30 + 1}`;
      applyOp(graph, featureOps.create(graph, name, "the interface no feature named", [], "coverage", "named in no functional spec"));
      featureParts.set(`feature:${kebab(name)}`, each.name);
      const groupEntries = group.map((surface) => [...entries.values()].find((entry) => entry.name === surface.name)).filter((entry): entry is InterfaceEntry => entry !== undefined);
      const api = state.pythonInterfaces?.[each.name];
      gaps.push(writeOne(`feature:${kebab(name)}`, { behaviours: [], entries: groupEntries, surfaces: group, ...(api !== undefined ? { pythonApi: api } : {}) }, `gap writer ${name}`));
    }
  }
  await Promise.all(gaps);
  // A file a behaviour loads that was not carried: carried now.
  if (found.loadsNotCarried.length > 0) state.carried = [...new Set([...(state.carried ?? []), ...found.loadsNotCarried])];
  // Gap features join the last module of their part.
  for (const each of parts) {
    const plan = modulePlans.get(each.name) ?? [];
    const placed = new Set(plan.flatMap((module) => module.features));
    const loose = graph.all("feature").filter((feature) => featureParts.get(feature.id) === each.name && !placed.has(feature.id) && state.features[stateKey(each.name, feature.id)]?.captured !== undefined).map((feature) => feature.id);
    if (loose.length > 0 && plan.length > 0) plan.at(-1)!.features.push(...loose);
    else if (loose.length > 0) plan.push({ name: kebab(each.name), concern: each.about, features: loose });
    modulePlans.set(each.name, plan);
  }
  placeModules();
  // The concepts the writers proposed, for every module of their part.
  for (const proposal of shared.proposed) {
    const owner = part(proposal.part);
    if (!owner.definitions.some((definition) => definition.concept === proposal.definition.concept)) owner.definitions.push(proposal.definition);
  }
  const after = coverage(graph, state, context.map);
  if (ended("coverage")) return { stopped: "coverage" };

  const passing = await suite.catch(() => 0);
  if (passing > 0) context.tracker.said(`the original passes ${passing} of its own tests: the scenarios recast from them need no trial`);

  // Every need still unresolved goes to a resolver, beside each module's checks: the graph the report tells is whole.
  const resolving = graph.unresolved().length > 0 ? resolveNeeds(context, built.index).catch(() => {}) : Promise.resolve();

  // Step 11: each module - readability, the interface checked, the trials.
  const pathsOf = (module: { features: Array<{ key: string }> }) => [...new Set(module.features.flatMap((feature) => ownedBy(graph, keyOf.get(feature.key) ?? "").map((id) => graph.node(id)?.evidence?.path).filter((path): path is string => path !== undefined)))];
  await perModuleStep(context, state, part, pathsOf);
  await resolving;
  if (ended("per-module")) return { stopped: "per-module" };

  // Step 12: the files, the testing scripts, the parser's check and the report.
  const result = await filesStep(context, state, {
    ...(options.writeScript !== undefined ? { writeScript: options.writeScript } : {}),
    first: stewardSection(steward),
    extraReport: graphSection(context, after),
  });
  ended("files");
  return { result };
}

/** A feature's capabilities and helpers, as the editor is shown them beside its functional specs. */
function capabilitiesLine(graph: Graph, feature: string | undefined): string {
  if (feature === undefined) return "";
  const { capabilities, helpers } = capabilitiesOf(graph, feature);
  const named = (entries: GraphNode[]) => entries.map((entry) => `\`${entry.name}\``).join(", ");
  return `${capabilities.length > 0 ? ` - capabilities: ${named(capabilities)}` : ""}${helpers.length > 0 ? `; helpers, part of them: ${named(helpers)}` : ""}`;
}

/**
 * The parts' glossary, for the shaper to merge concepts that are one: the merged ones' definitions gone, every use of
 * them - in a definition, a req, a convention - the kept one's, and the kept one's definition the shaper's when it gave one.
 */
function shapeConcepts(graph: Graph, parts: Part[]): ShapeConcepts {
  return {
    known: new Set(parts.flatMap((each) => each.definitions.map((definition) => definition.concept))),
    merge(keep, merged, text) {
      const swap = (line: string) => merged.reduce((out, concept) => out.split(concept).join(keep), line);
      for (const each of parts) {
        if (!each.definitions.some((definition) => definition.concept === keep || merged.includes(definition.concept))) continue;
        each.definitions = each.definitions.filter((definition) => !merged.includes(definition.concept) || definition.concept === keep).map((definition) => ({ ...definition, text: definition.concept === keep && text !== undefined ? text : swap(definition.text) }));
        each.implementationReqs = each.implementationReqs.map(swap);
        each.testReqs = each.testReqs.map(swap);
        each.conventions = (each.conventions ?? []).map((convention) => ({ ...convention, text: swap(convention.text) }));
      }
      for (const node of graph.all("concept").filter((candidate) => merged.includes(candidate.name ?? "") && candidate.name !== keep)) graph.apply({ nodes: [{ ...node, status: "removed", why: `the same idea as ${keep}: merged by the shaper` }] });
    },
  };
}

/**
 * Where a feature's module sits, for its writer: its place in the part's chain, and what the modules before it build -
 * the capabilities their features are seeded by, a command by its name, an operation of the library by its import path.
 * What is built after it is not there when its module is conformance tested.
 */
export function writerModule(graph: Graph, plan: ModulePlan[], feature: string): WriterModule | undefined {
  const at = plan.findIndex((module) => module.features.includes(feature));
  if (at === -1) return undefined;
  const builds = (module: ModulePlan) =>
    module.features
      .flatMap((id) => graph.into(id, "seeds").map((edge) => graph.node(edge.from)))
      .filter((entry): entry is GraphNode => entry !== undefined && (["command", "route", "screen"].includes(entry.type ?? "") || (entry.type === "export" && (entry.signature ?? "").startsWith("("))))
      .map((entry) => entry.name!)
      .slice(0, 20);
  return {
    name: plan[at]!.name,
    concern: plan[at]!.concern,
    at: at + 1,
    of: plan.length,
    builds: builds(plan[at]!),
    before: plan.slice(0, at).map((module) => ({ name: module.name, concern: module.concern, builds: builds(module) })),
    after: plan.slice(at + 1).map((module) => module.name),
  };
}

/**
 * The cards' exports as interface entries: each exposes the behaviours its card says, and names its symbol. A name
 * re-exported - `plain_parser.plain_file_parser`, the package's own name for `plain_parser.plain_file.plain_file_parser` -
 * is one entry with both import paths, named by where it is defined: one feature, one writer, one concept.
 */
export function exportEntries(cards: Card[], g: Graph): Fragment {
  const leads = cards.flatMap((card) => card.interface.filter((item) => item.type === "export").map((lead) => ({ card, lead })));
  const symbols = g.all("symbol");
  // Its symbol: in the file the card cites, else the one definition of that name in the codebase - a re-export's.
  const symbolOf = (lead: Card["interface"][number]): GraphNode | undefined => {
    const name = lead.name.split(".").at(-1);
    const here = symbols.find((node) => node.file === lead.path && node.name === name);
    if (here !== undefined) return here;
    const named = symbols.filter((node) => node.name === name);
    return named.length === 1 ? named[0] : undefined;
  };
  const groups = new Map<string, Array<{ card: Card; lead: Card["interface"][number]; symbol?: GraphNode }>>();
  for (const { card, lead } of leads) {
    const symbol = symbolOf(lead);
    const key = symbol?.id ?? lead.name;
    groups.set(key, [...(groups.get(key) ?? []), { card, lead, ...(symbol !== undefined ? { symbol } : {}) }]);
  }
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const members of groups.values()) {
    const symbol = members[0]!.symbol;
    // Named by where it is defined; the other import paths are its aliases.
    const main = members.find((member) => symbol !== undefined && member.lead.path === symbol.file) ?? members[0]!;
    const id = `entry:export:${main.lead.name}`;
    if (g.node(id) !== undefined || nodes.some((node) => node.id === id)) continue;
    const aliases = [...new Set(members.map((member) => member.lead.name).filter((name) => name !== main.lead.name))];
    const signature = main.lead.signature ?? members.find((member) => member.lead.signature !== undefined)?.lead.signature;
    nodes.push({ id, kind: "entry", made_by: `task:cards/${main.card.chunk}`, status: "active", type: "export", name: main.lead.name, where: `${main.lead.path}:${main.lead.line}`, ...(aliases.length > 0 ? { aliases } : {}), ...(signature !== undefined ? { signature } : {}) });
    if (symbol !== undefined) edges.push({ id: edgeId("names", id, symbol.id), from: id, to: symbol.id, kind: "names", made_by: "code", status: "active" });
    for (const { card, lead } of members) {
      for (const behaviour of lead.behaviours) {
        const found = card.behaviours.find((candidate) => candidate.id === behaviour);
        if (found === undefined) continue;
        const to = `bhv:${found.evidence.path}:${found.evidence.line}`;
        if (!edges.some((edge) => edge.id === edgeId("exposes", id, to))) edges.push({ id: edgeId("exposes", id, to), from: id, to, kind: "exposes", made_by: "code", status: "active" });
      }
    }
  }
  return { nodes, edges };
}

/** A task that failed outright, after the provider's retries: said, and the capture goes on without it. */
function failed(context: FlowContext, what: string, error: unknown): void {
  context.tracker.said(`${what} failed: ${error instanceof Error ? error.message : String(error)} - the capture goes on without it`);
}

/** What the steward changed, first in the report: a checker can be wrong too. */
function stewardSection(lines: StewardLine[]): string {
  return [
    "## What the steward changed",
    "",
    ...(lines.length === 0
      ? ["Nothing: no signal fired at either checkpoint."]
      : lines.map((line) => `- Checkpoint ${line.checkpoint}, ${line.signal} (${line.item}): ${line.fix ?? "no fix held"}${line.why !== undefined ? ` - ${line.why}` : ""}${line.held ? "" : " - still off when measured again; the capture went on as it was"}`)),
    "",
  ].join("\n");
}

/** The graph in the report: what it holds, the features and the modules, and what coverage found. */
function graphSection(context: FlowContext, found: ReturnType<typeof coverage>): string {
  const graph = context.graph;
  const counts = graph.counts();
  return [
    "## The graph",
    "",
    `Nodes: ${Object.entries(counts.nodes).map(([kind, count]) => `${count} ${kind}`).join(", ")}. Edges: ${Object.entries(counts.edges).map(([kind, count]) => `${count} ${kind}`).join(", ")}; ${counts.unresolved} unresolved. It is in \`.turri/capture/graph/\`, and each task's result in \`.turri/capture/tasks/\`.`,
    "",
    "Features, each with the behaviours it owns:",
    "",
    ...graph.all("feature").map((feature) => `- ${feature.id} (${ownedBy(graph, feature.id).length}) - ${feature.about ?? ""}${feature.why !== undefined ? ` - ${feature.why}` : ""}`),
    "",
    "Coverage:",
    "",
    ...coverageLines(found),
    "",
  ].join("\n");
}

const GROUPING_TOOL = {
  name: "submit_capture_grouping",
  label: "Submit the grouping",
  description: "Settle one group of behaviours several features reach: keep it as a feature of its own (its name and line), merge it into one of the features that reach it, or drop it as plumbing no user sees. Call it once.",
  parameters: Type.Object({
    decision: Type.String({ description: "keep, merge or drop." }),
    into: Type.Optional(Type.String({ description: "For merge: the feature id it goes into." })),
    name: Type.Optional(Type.String({ description: "For keep: the feature's name, short kebab-case, by its concepts." })),
    about: Type.Optional(Type.String({ description: "For keep: a line, what a user does or sees." })),
    why: Type.String(),
  }),
  convert: (params: Record<string, unknown>) => ({ decision: text(params.decision), into: text(params.into), name: text(params.name), about: text(params.about), why: text(params.why) }),
};

/** Step 6's small agents: each group several features reach - a feature of its own as proposed - settled by one, all at once. */
async function unclearGroups(context: FlowContext): Promise<void> {
  const graph = context.graph;
  const unclear = graph.all("feature").filter((feature) => graph.into(feature.id, "seeds").length === 0);
  if (unclear.length === 0) return;
  await Promise.all(
    unclear.map(async (feature) => {
      const referrers = (feature.why ?? "").replace(/^reached from \d+ features: /, "").split(", ").map((name) => `feature:${name}`).filter((id) => graph.node(id) !== undefined);
      const task = taskText("facts", renderPrompt("capture/graph/unclear"), [
        `<the group ${feature.id}>\n${ownedBy(graph, feature.id).map((id) => `- ${id}: ${graph.node(id)?.text ?? ""}`).join("\n")}\n</the group ${feature.id}>`,
        `<the features that reach it>\n${referrers.map((id) => `- ${id} - ${graph.node(id)?.about ?? ""}`).join("\n") || "None."}\n</the features that reach it>`,
      ]);
      const made = await context.store.run({ step: "features", task: `unclear ${feature.id}`, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
        const submit = submitTool(GROUPING_TOOL);
        const { answer } = await stepAgent(context, { label: `unclear ${feature.name}`, tier: "capture-analysis", effort: "low", task, reads: true, rules: false, tools: [submit.tool] }, meter, (session) =>
          session.untilHolds("", submit, (given) => [
            ...(["keep", "merge", "drop"].includes(given.decision) ? [] : ["Decide keep, merge or drop."]),
            ...(given.decision === "merge" && !referrers.includes(given.into) ? [`Merge it into one of ${referrers.join(", ")}.`] : []),
            ...(given.decision === "keep" && (given.name === "" || given.about === "") ? ["Give the feature its name and its line."] : []),
            ...(given.why === "" ? ["Say why."] : []),
          ]),
        );
        return { value: answer, ok: answer !== undefined };
      });
      const decision = made.value;
      if (decision === undefined || decision.decision === "keep") {
        if (decision !== undefined) {
          const renamed = featureOps.create(graph, decision.name, decision.about, ownedBy(graph, feature.id), "unclear", decision.why);
          if (`feature:${kebab(decision.name)}` !== feature.id) applyOp(graph, { ...renamed, nodes: [...(renamed.nodes ?? []), { ...feature, status: "removed", why: `renamed ${decision.name}` }], edges: [...(renamed.edges ?? [])] });
          else graph.apply({ nodes: [{ ...feature, about: decision.about }] });
        }
        return;
      }
      if (decision.decision === "merge") applyOp(graph, featureOps.merge(graph, feature.id, decision.into, "unclear", decision.why));
      else applyOp(graph, featureOps.drop(graph, feature.id, "unclear", decision.why));
    }),
  );
}

export { featureKey };
export type { Part };
