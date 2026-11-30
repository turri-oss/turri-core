import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type TObject } from "typebox";
import { ask, BEGIN, createExecutor, timeTurns } from "../../pi.ts";
import { renderPrompt } from "../../prompts.ts";
import { confinedTools } from "../../regenerate/confine.ts";
import { STDLIB_DIR } from "../../regenerate/paths.ts";
import { RETRIES, text, turnLimit, watched, type AgentWatch } from "../agents.ts";
import type { CaptureRole } from "../models.ts";
import type { Meter } from "./tasks.ts";

/**
 * An agent of the graph capture: a session whose whole task is its system prompt, with the read-only tools over the
 * codebase (or a shell on a copy of it), the tools its step gives it - the graph's, among them - and one or more submit
 * tools, each the end of one phase of its work: a card's agent submits its card, then, once every card is there, its
 * edges, in the same session. What it submits is checked by code and sent back with what is wrong, twice at most.
 */

export interface FlowAgentOptions {
  plainDir: string;
  root: string;
  /** In the ledger, the transcripts and capture-stats: `capture card chunk:src/calc.py`. */
  label: string;
  /** `provider/model:thinking`: the step's tier and effort. */
  model?: string;
  /** Whose turn limit it has. */
  role: CaptureRole;
  /** Its system prompt: what it is and its step's prompt - the same for every agent of the step. */
  task: string;
  /** Its own context, before its first message: what it alone is given. */
  first?: string;
  reads: boolean;
  rules: boolean | readonly string[];
  tools: ToolDefinition[];
  shell?: { workdir: string; home: string };
  turnAtLeastMs?: number;
  signal?: AbortSignal;
  watch?: AgentWatch;
  meter: Meter;
}

/** A submit tool: what was last handed over, converted. */
export interface Submit<A> {
  tool: ToolDefinition;
  name: string;
  take(): A | undefined;
  finding(): string;
}

export function submitTool<A>(spec: { name: string; label: string; description: string; parameters: TObject; convert: (params: Record<string, unknown>) => A }): Submit<A> {
  let answer: A | undefined;
  let finding = "";
  const tool = defineTool({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: Type.Object({ ...spec.parameters.properties, finding: Type.String({ description: "For the person watching: one short sentence naming the most useful thing you found. A concrete example, not a count." }) }),
    async execute(_id, params) {
      const { finding: said, ...work } = params as Record<string, unknown>;
      answer = spec.convert(work);
      finding = text(said);
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  return {
    tool,
    name: spec.name,
    take: () => {
      const taken = answer;
      answer = undefined;
      return taken;
    },
    finding: () => finding,
  };
}

/** A tool that answers a question from the graph, or records something in it: its text is what the agent reads. */
export function graphTool(spec: { name: string; label: string; description: string; parameters: TObject; run: (params: Record<string, unknown>) => string | Promise<string> }): ToolDefinition {
  return defineTool({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: spec.parameters,
    async execute(_id, params) {
      return { content: [{ type: "text" as const, text: await spec.run(params as Record<string, unknown>) }], details: {} };
    },
  }) as ToolDefinition;
}

export interface FlowSession {
  /** One turn: the opening, or what comes next. `only` limits the tools of this turn. */
  turn(message: string, only?: string[]): Promise<void>;
  /** Send a submission back until it holds, or the retries run out. */
  untilHolds<A>(opening: string, submit: Submit<A>, check: (answer: A) => string[] | Promise<string[]>, only?: string[]): Promise<{ answer?: A; problems: string[] }>;
  dispose(): void;
}

/** A metered watch: the tracker's, and the task's cost. */
function metered(watch: AgentWatch | undefined, meter: Meter): AgentWatch {
  return {
    started: () => watch?.started(),
    plan: (line) => watch?.plan(line),
    did: (line) => watch?.did(line),
    now: (label) => watch?.now(label),
    spent: (cost) => {
      meter.cost += cost;
      watch?.spent(cost);
    },
    finding: (line) => watch?.finding(line),
    ended: () => watch?.ended(),
  };
}

/** Open an agent's session, run `work` with it, and close it - its cost on the meter, its transcript's file too. */
export async function withAgent<T>(options: FlowAgentOptions, work: (session: FlowSession) => Promise<T>): Promise<T> {
  const watch = metered(options.watch, options.meter);
  return watched(watch, options.signal, async () => {
    const fence =
      options.shell !== undefined
        ? confinedTools({ workdir: options.shell.workdir, read: [options.shell.workdir], write: [options.shell.workdir], shellHome: options.shell.home })
        : options.reads
          ? confinedTools({ workdir: options.root, read: [options.root, STDLIB_DIR], write: [], noBash: true })
          : undefined;
    const submits = options.tools.map((tool) => tool.name).filter((name) => name.startsWith("submit_"));
    // A shell's walls name its own copy of the original, so they are its own context: in its system prompt they would
    // keep every other agent of its step from the provider's cache of the rest.
    const own = options.shell !== undefined && fence !== undefined ? fence.note : "";
    const session = await createExecutor({
      cwd: options.plainDir,
      customTools: [...options.tools, ...(fence?.tools ?? [])],
      tools: [...(fence?.names ?? []), ...options.tools.map((tool) => tool.name)],
      ...(options.model !== undefined ? { model: options.model } : {}),
      rules: options.rules,
      label: options.label,
      ...(fence !== undefined && own === "" ? { system: fence.note } : {}),
      task: options.task,
      // A guard against a loop, not a cap on the work: small tasks keep the cost down.
      budget: { calls: 120, finish: submits },
    });
    const file = (session as unknown as { sessionFile?: string }).sessionFile;
    if (file !== undefined) options.meter.session = file;
    const limit = turnLimit(options.plainDir, options.role);
    timeTurns(session, limit === 0 ? 0 : Math.max(limit, options.turnAtLeastMs ?? 0));
    let opened = false;
    const turn = async (message: string, only?: string[]) => {
      const first = !opened;
      opened = true;
      const opening = [BEGIN, own, options.first ?? "", message].filter((part) => part !== "").join("\n\n");
      await ask(session, first ? opening : message, undefined, only !== undefined ? { onlyTools: [...(fence?.names ?? []), ...only] } : undefined);
    };
    const flow: FlowSession = {
      turn,
      untilHolds: async <A>(opening: string, submit: Submit<A>, check: (answer: A) => string[] | Promise<string[]>, only?: string[]) => {
        await turn(opening, only);
        let problems: string[] = [];
        for (let again = 0; ; again += 1) {
          const answer = submit.take();
          problems = answer === undefined ? [`You did not call ${submit.name}.`] : await check(answer);
          if (problems.length === 0) {
            if (submit.finding()) watch.finding(submit.finding());
            return { answer, problems };
          }
          options.meter.sentBack += 1;
          options.meter.problems.push(...problems);
          if (again >= RETRIES) return { problems };
          await turn(renderPrompt("agent/answer-does-not-hold", { problems: problems.join("\n- "), submit: submit.name }), only);
        }
      },
      dispose: () => session.dispose(),
    };
    try {
      return await work(flow);
    } finally {
      session.dispose();
    }
  });
}
