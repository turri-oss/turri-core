import type { AgentSession, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { reportActivity } from "../context/index.ts";
import { record } from "../ledger/index.ts";
import { modelEventOf, stopTurn } from "./turn-state.ts";

/** The tools a session's turn may use, while one is restricted (ask's `onlyTools`). */
const turnTools = new WeakMap<AgentSession, Set<string>>();

/** How many calls a restricted turn may have refused before it is stopped. */
export const REFUSED_BEFORE_STOP = 3;

/**
 * `run`, with every tool of the session but `names` refused (guardRepeats refuses them) until it ends. The tools
 * themselves are left as they are, so the tools the model is sent - and its prompt cache - stay the same.
 */
export async function withOnlyTools<T>(session: AgentSession, names: string[], run: () => Promise<T>): Promise<T> {
  turnTools.set(session, new Set(names));
  try {
    return await run();
  } finally {
    turnTools.delete(session);
  }
}

/** How many calls to one tool may fail in a row, nothing going through, before the agent's turn is stopped. */
export const FAILURES_BEFORE_STOP = 10;

/** How many times running the very same tool call is let through before it is refused, and before the turn is stopped. */
export const REPEATS_ALLOWED = 3;

export const REPEATS_BEFORE_STOP = 6;

/** JSON with every object's keys in order, so two ways of writing the same arguments read the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

/** Tools that only look: calling one again, with nothing changed since, gives the same answer. */
const LOOKING_TOOLS = new Set(["read", "grep", "find", "ls"]);

/** How many tool calls an agent that has one thing to decide may make before it is told to decide. */
export interface CallBudget {
  calls: number;
  /** The tools that hand over the decision - still let through past the budget. */
  finish: string[];
}

/**
 * Tools that notice an agent going round in a circle. The same call again and again with nothing in
 * between; or a look - read, grep, find, ls - made again with nothing changed since, however many
 * other looks came between: the same answer comes back. The first few go through; after that the
 * call is refused with what is happening, and if the agent carries on regardless its turn is
 * stopped - the harness goes on from there, as after any turn.
 *
 * With a budget, an agent that has one thing to decide - a verdict, a review, an account - is told
 * to decide once it has made that many calls: every tool but the one that hands it over refuses,
 * and past twice the budget its turn is stopped. Handing it over starts the count again, and forgets
 * the looks: a reviewer kept for the next review reads the files as they are by then.
 */
export function guardRepeats(tools: ToolDefinition[], session: () => AgentSession | undefined, budget?: CallBudget): ToolDefinition[] {
  let last: string | undefined;
  let times = 0;
  // Looks made since the last call that could change anything, and how often each.
  const looks = new Map<string, number>();
  let calls = 0;
  // Calls refused in the restricted turn under way, and which turn's set that was.
  let refused = 0;
  let refusedIn: Set<string> | undefined;
  /** The agent a refusal is of, for the ledger. */
  const guardPlace = () => {
    const current = session();
    return current !== undefined ? { agent: modelEventOf(current) } : {};
  };
  return tools.map((tool) => ({
    ...tool,
    execute: async (...args: Parameters<ToolDefinition["execute"]>) => {
      const [, params] = args;
      const current = session();
      const only = current !== undefined ? turnTools.get(current) : undefined;
      if (only !== undefined && !only.has(tool.name)) {
        if (refusedIn !== only) ((refused = 0), (refusedIn = only));
        refused += 1;
        record({ kind: "guard.refused", rule: "restricted", tool: tool.name, times: refused }, guardPlace());
        if (refused > REFUSED_BEFORE_STOP) {
          reportActivity(`  stopped the agent's turn: ${refused} calls to tools this turn does not have`);
          stopTurn(current, `${refused} calls to tools this turn does not have`);
          throw new Error(`Stopped: ${refused} calls to tools this turn does not have.`);
        }
        throw new Error(
          `Not run: your work is done and checked - this turn is for ${[...only].join(" and ")} alone, and nothing else is ` +
            `run. Call ${[...only].join(" or ")}, then finish.`,
        );
      }
      calls += 1;
      if (budget !== undefined && !budget.finish.includes(tool.name) && calls > budget.calls) {
        record({ kind: "guard.refused", rule: "budget", tool: tool.name, times: calls - budget.calls }, guardPlace());
        if (calls > budget.calls * 2) {
          reportActivity(`  stopped the agent's turn: ${calls} tool calls, past its budget of ${budget.calls}`);
          stopTurn(session(), `${calls} tool calls, past its budget of ${budget.calls}`);
          throw new Error(`Stopped: ${calls} tool calls, past the budget of ${budget.calls}.`);
        }
        throw new Error(
          `Not run: you have made ${budget.calls} tool calls, which is all you have. Decide now with what you know: call ` + `${budget.finish.join(" or ")}.`,
        );
      }
      let key: string;
      try {
        // The same call is the same whatever order its arguments come in: models reorder them freely.
        key = `${tool.name} ${canonicalJson(params ?? {})}`;
      } catch {
        key = `${tool.name} ${String(Math.random())}`;
      }
      times = key === last ? times + 1 : 1;
      last = key;
      let repeats = times;
      if (LOOKING_TOOLS.has(tool.name)) {
        const seen = (looks.get(key) ?? 0) + 1;
        looks.set(key, seen);
        repeats = Math.max(repeats, seen);
      } else {
        // Anything else may have changed what a look would find.
        looks.clear();
      }
      if (repeats > REPEATS_ALLOWED) record({ kind: "guard.refused", rule: "repeat", tool: tool.name, times: repeats }, guardPlace());
      if (repeats > REPEATS_BEFORE_STOP) {
        reportActivity(`  stopped the agent's turn: it made the same ${tool.name} call ${repeats} times with nothing changed`);
        stopTurn(session(), `the same ${tool.name} call ${repeats} times with nothing changed`);
        throw new Error(`Stopped: the same ${tool.name} call ${repeats} times with nothing changed.`);
      }
      if (repeats > REPEATS_ALLOWED) {
        reportActivity(`  refused a repeated ${tool.name} call (${repeats} times with nothing changed)`);
        throw new Error(
          `Not run: you have made this exact ${tool.name} call ${repeats} times, with nothing changed since - so it would give ` +
            "the same result again. Stop repeating it: use what it already told you, do something different, or finish. " +
            `After ${REPEATS_BEFORE_STOP} your turn is stopped.`,
        );
      }
      const result = await tool.execute(...args);
      // The decision handed over ends the round: a session kept for the next one starts it with its whole budget.
      if (budget?.finish.includes(tool.name)) {
        calls = 0;
        last = undefined;
        times = 0;
        looks.clear();
      }
      return result;
    },
  })) as ToolDefinition[];
}
