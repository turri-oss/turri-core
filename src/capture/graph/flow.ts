import { join } from "node:path";
import { ledgerRun, ledgerWanted, record, startLedger } from "../../regenerate/ledger.ts";
import type { CodeMap } from "../map.ts";
import type { ScriptWriter } from "../scripts.ts";
import type { CaptureRole } from "../models.ts";
import { CAPTURE_STAGES, type CaptureStage, type CaptureTracker } from "../progress.ts";
import { captureDir, saveState, type CaptureState } from "../state.ts";
import { sortCarryChunk, cardsStep } from "./build-graph.ts";
import type { FlowContext } from "./context.ts";
import { readBrief } from "./context.ts";
import { checkExpectations, readExpectations, type Expectations } from "./expect.ts";
import { Graph, invariants } from "./graph.ts";
import { pacers, TaskStore } from "./tasks.ts";
import { laterSteps, type LaterResult } from "./later.ts";

/**
 * The graph capture (docs/capture.md): every task runs as soon as its inputs exist, each result in a file of its own
 * under the hash of its inputs, and the graph written after each step for a person and for jq. `until` stops after a
 * step; a run after it goes on from there, reusing every result whose inputs did not change.
 */

export const FLOW_STEPS = CAPTURE_STAGES;
export type FlowStep = CaptureStage;

export function isFlowStep(value: string): value is FlowStep {
  return (FLOW_STEPS as readonly string[]).includes(value);
}

export interface FlowOptions {
  root: string;
  plainDir: string;
  map: CodeMap;
  tracker: CaptureTracker;
  state: CaptureState;
  tiers: Record<CaptureRole, string | undefined> & { harness: string | undefined };
  signal?: AbortSignal;
  until?: FlowStep;
  /** How many agents of one model at once to start with; they grow until the provider pushes back. */
  parallel?: number;
  configFrom?: string;
  /** Writes a part's testing script: turri's skill for it unless given. */
  writeScript?: ScriptWriter;
  /** Tasks to run again, by a part of their name, every other result read back. */
  again?: string[];
}

export type FlowResult = { stopped: FlowStep } | LaterResult;

/** Where the merged graph is written after each step. */
export function graphDir(plainDir: string): string {
  return join(captureDir(plainDir), "graph");
}

export async function runFlow(options: FlowOptions): Promise<FlowResult> {
  const stopLedger = ledgerRun() === undefined && ledgerWanted() ? startLedger({ mode: "capture", project: options.plainDir }) : undefined;
  const paced = pacers(options.parallel ?? 8, 48);
  const context: FlowContext = {
    root: options.root,
    plainDir: options.plainDir,
    map: options.map,
    tracker: options.tracker,
    store: new TaskStore(options.plainDir, options.again ?? []),
    graph: new Graph(),
    tiers: options.tiers,
    pacer: paced.of,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
  const brief = readBrief(options.plainDir, options.root);
  if (brief !== undefined) context.brief = brief;
  const expected = readExpectations(options.plainDir, options.root);
  const started = Date.now();
  let sortedChunks: Array<{ type: string }> = [];
  let stepStarted = Date.now();
  let tasksBefore = 0;
  /** A step's end: the graph written, its expectations checked, a fact in the ledger. True when the capture stops here. */
  const ended = (step: FlowStep, check?: "cards" | "edges" | "overview" | "features"): boolean => {
    context.graph.write(graphDir(options.plainDir));
    record({ kind: "capture.step", step, ms: Date.now() - stepStarted, tasks: context.store.records.length - tasksBefore }, { project: options.plainDir });
    if (check !== undefined && expected !== undefined) expectationsAfter(expected, context, step, check);
    invariantsAfter(context, step);
    options.tracker.said(`${step} done${stepCounts(context, step)} - ${Math.round((Date.now() - started) / 1000)}s`);
    const next = FLOW_STEPS[FLOW_STEPS.indexOf(step) + 1];
    if (next !== undefined && options.until !== step) options.tracker.stage(next, next === "tests" ? sortedChunks.filter((chunk) => chunk.type !== "source").length : 0);
    stepStarted = Date.now();
    tasksBefore = context.store.records.length;
    return options.until === step;
  };
  try {
    options.tracker.stage("sort");
    const sorted = await sortCarryChunk(context);
    sortedChunks = sorted.chunks;
    options.state.carried = sorted.carried;
    options.state.survey = { parts: [], leftOut: sorted.leftOut, assumptions: [] };
    saveState(options.plainDir, options.state);
    if (ended("sort")) return { stopped: "sort" };
    options.tracker.stage("cards", sorted.chunks.filter((chunk) => chunk.type === "source").length);
    const later = laterSteps(context, options, sorted, { ended });
    const built = await cardsStep(context, sorted.chunks, {
      edges: options.until !== "cards",
      published: (card) => {
        options.tracker.worked();
        later.published(card);
      },
    });
    if (ended("cards", "cards")) return { stopped: "cards" };
    if (ended("edges", "edges")) return { stopped: "edges" };
    return await later.run(built);
  } finally {
    paced.stop();
    stopLedger?.();
  }
}

function stepCounts(context: FlowContext, step: FlowStep): string {
  const counts = context.graph.counts();
  if (step === "sort") return `: ${counts.nodes.chunk ?? 0} evidence chunks, ${counts.nodes.file ?? 0} files not captured`;
  if (step === "cards") return `: ${counts.nodes.chunk ?? 0} chunks, ${counts.nodes.behaviour ?? 0} behaviours, ${counts.nodes.symbol ?? 0} symbols, ${counts.nodes.state ?? 0} states`;
  if (step === "edges") return `: ${Object.values(counts.edges).reduce((sum, count) => sum + count, 0)} edges, ${counts.unresolved} unresolved`;
  if (step === "features") return `: ${counts.nodes.feature ?? 0} features`;
  if (step === "modules") return `: ${counts.nodes.module ?? 0} modules`;
  return "";
}

/** What must always hold, once the step that makes it is past: the owners after the features, the modules after theirs, the written features after the writers. */
function invariantsAfter(context: FlowContext, step: FlowStep): void {
  const at = FLOW_STEPS.indexOf(step);
  const past = (other: FlowStep) => at >= FLOW_STEPS.indexOf(other);
  if (!past("features")) return;
  const problems = invariants(context.graph, { owners: true, modules: past("modules") && context.graph.all("module").length > 0, written: past("writers") });
  record({ kind: "capture.invariants", step, held: problems.length === 0, problems: problems.slice(0, 20) }, { project: context.plainDir });
  if (problems.length > 0) context.tracker.said(`after ${step}, ${problems.length} thing${problems.length === 1 ? "" : "s"} that must hold did not: ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? "; ..." : ""}`);
}

function expectationsAfter(expected: Expectations, context: FlowContext, step: FlowStep, check: "cards" | "edges" | "overview" | "features"): void {
  const { held, missed } = checkExpectations(expected, context.graph, check);
  if (held + missed.length === 0) return;
  record({ kind: "capture.expect", step, held, missed }, { project: context.plainDir });
  context.tracker.said(`expectations after ${step}: ${held} held${missed.length > 0 ? `, missed ${missed.join("; ")}` : ""}`);
}
