import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { renderPrompt } from "../../prompts.ts";
import { capturePrompt, CAPTURE_PLAN_NOTE, CAPTURE_TURN_LIMIT_MS } from "../agents.ts";
import type { CodeMap } from "../map.ts";
import type { CaptureRole } from "../models.ts";
import type { CaptureTracker } from "../progress.ts";
import { captureDir } from "../state.ts";
import { withAgent, type FlowSession } from "./agent.ts";
import type { Graph } from "./graph.ts";
import type { Meter, Pacer, TaskStore } from "./tasks.ts";

/** How hard an agent of a step thinks: the step's, over its tier's (docs/capture.md, "Models"). */
export type Effort = "low" | "medium" | "high";

/** What every step of the graph capture works in: the codebase, the output, the store of results, the graph, the models. */
export interface FlowContext {
  root: string;
  plainDir: string;
  map: CodeMap;
  tracker: CaptureTracker;
  store: TaskStore;
  graph: Graph;
  /** Each tier's model, `provider/model[:thinking]`; the steward's is the harness model. */
  tiers: Record<CaptureRole, string | undefined> & { harness: string | undefined };
  pacer: (model: string | undefined) => Pacer;
  signal?: AbortSignal;
  /** What the chat compiled before the capture, `.turri/capture/brief.md`: the README's, the docs', the person's words. */
  brief?: string;
  /** Agents of one step that share their prompt's start, held until the first has cached it (`stepAgent`'s `gate`). */
  gates?: Map<string, Promise<void>>;
}

/** A tier's model at a step's effort: the step's effort over the tier's own thinking. */
export function modelAt(context: FlowContext, tier: CaptureRole | "harness", effort: Effort | undefined): string | undefined {
  const model = context.tiers[tier];
  if (model === undefined || effort === undefined) return model;
  return `${model.replace(/:(off|minimal|low|medium|high|xhigh)$/, "")}:${effort}`;
}

export function codebaseBlock(root: string): string {
  return `<codebase>\n${root}\n</codebase>`;
}

/** The brief the chat compiled, as an agent is given it - or nothing. */
export function briefBlock(context: FlowContext): string {
  return context.brief !== undefined && context.brief.trim() !== "" ? `<brief>\n${context.brief.trim()}\n</brief>` : "";
}

export function readBrief(plainDir: string, root: string): string | undefined {
  for (const file of [join(captureDir(plainDir), "brief.md"), join(root, ".turri", "capture", "brief.md")]) {
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  return undefined;
}

/**
 * An agent's task, in two: its system prompt - what kind of capture agent it is, its step's prompt and the plan note,
 * the same for every agent of the step - and its first message, what it alone is given. The provider caches a prompt
 * only up to a block's end, so the step's agents share the system prompt's cache only when their own context is not
 * in it. Unlike turri's other agents, a capture agent is never compacted: nothing sums its first message up.
 */
export interface Task {
  system: string;
  first: string;
}

export function taskText(intro: "facts" | "writer", prompt: string, context: string[]): Task {
  const opening = intro === "writer" ? capturePrompt("capture") : renderPrompt("capture/graph/facts");
  return { system: [opening, prompt, CAPTURE_PLAN_NOTE].join("\n\n"), first: context.filter((part) => part !== "").join("\n\n") };
}

export interface StepAgent {
  label: string;
  tier: CaptureRole | "harness";
  effort?: Effort;
  task: Task;
  reads: boolean;
  rules: boolean | readonly string[];
  tools: ToolDefinition[];
  shell?: { workdir: string; home: string };
  turnAtLeastMs?: number;
  /**
   * False for an agent that waits between its phases - a card's for every card - and paces each phase itself: a slot
   * held through the wait would stop the cards it waits for from starting.
   */
  paced?: boolean;
  /**
   * Agents of a step that share the start of their prompt - the rules, the tools, the step's prompt - and start at once:
   * the first goes alone and the rest wait until its first answer streams, so they read the provider's cache of that
   * start rather than each writing it. At most `GATE_MS` - a gate that never opens costs no more than the wait.
   */
  gate?: string;
}

const GATE_MS = 10_000;

/** An agent of a step, paced by its model, watched by the tracker, its cost on its task's meter. */
export async function stepAgent<T>(context: FlowContext, agent: StepAgent, meter: Meter, work: (session: FlowSession) => Promise<T>): Promise<T> {
  const model = modelAt(context, agent.tier, agent.effort);
  const paced = agent.paced === false ? <R>(work: () => Promise<R>) => work() : <R>(work: () => Promise<R>) => context.pacer(model).run(work);
  const watch = context.tracker.agent(agent.label, agent.label);
  let open: (() => void) | undefined;
  if (agent.gate !== undefined) {
    const gates = (context.gates ??= new Map());
    const key = `${agent.gate} ${model ?? ""}`;
    const held = gates.get(key);
    if (held !== undefined) await held;
    else gates.set(key, new Promise<void>((resolve) => {
      open = resolve;
      setTimeout(resolve, GATE_MS).unref?.();
    }));
  }
  const opening = open === undefined ? watch : {
    ...watch,
    now: (label: string | undefined) => {
      // The first answer streams: its prompt's start is cached, and the others may go.
      if (label !== undefined && label !== "waiting for the model") open?.();
      watch.now(label);
    },
    ended: () => {
      open?.();
      watch.ended();
    },
  };
  return paced(() =>
    withAgent(
      {
        plainDir: context.plainDir,
        root: context.root,
        label: `capture ${agent.label}`,
        ...(model !== undefined ? { model } : {}),
        role: agent.tier === "harness" ? "capture" : agent.tier,
        task: agent.task.system,
        first: agent.task.first,
        reads: agent.reads,
        rules: agent.rules,
        tools: agent.tools,
        ...(agent.shell !== undefined ? { shell: agent.shell } : {}),
        // A capture agent's turn has ten minutes at least: a project's `turn-limit` is set for coding turns - two minutes
        // in init-config's template - and stopped a writer mid-record, to finish in a turn of its own.
        turnAtLeastMs: Math.max(agent.turnAtLeastMs ?? 0, CAPTURE_TURN_LIMIT_MS),
        ...(context.signal !== undefined ? { signal: context.signal } : {}),
        watch: opening,
        meter,
      },
      work,
    ),
  );
}
