import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { readProjectConfig, projectRootOf } from "../project/index.ts";
import { reportActivity, reportUsage, reportAgent, reportModelEvent } from "../context/index.ts";
import { debugLogOf } from "../ledger/index.ts";
import { agentOf, modelEventOf } from "./turn-state.ts";

/** How a session's work is summed up when it gets larger than the threshold: what the summary has to keep, for its role. */
export interface Compaction {
  instructions: string;
  /** Tokens of conversation - past the system prompt - past which it is compacted. Default: the project's compact-at, else DEFAULT_COMPACT_AT. */
  atTokens?: number;
}

/** Tokens of conversation past which a session that keeps working is compacted, when the project does not say. */
export const DEFAULT_COMPACT_AT = 100_000;

const compactions = new WeakMap<object, Required<Compaction>>();

/** Have a session compacted between turns, as `compaction` says: what createExecutor does for an agent given one. */
export function keepCompacted(session: object, compaction: Required<Compaction>): void {
  compactions.set(session, compaction);
}

/** A rough count, as pi's own estimate makes it: four characters a token. */
function tokensIn(text: string): number {
  return Math.ceil(text.length / 4);
}

function thousands(tokens: number): string {
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : `${tokens}`;
}

/**
 * Compact a session's work when its conversation - what it has done, not its instructions - has got larger than its
 * threshold. An agent that keeps its session through a job re-reads everything it did on every call: this keeps
 * that bounded, as pi's own compaction does only when the context window is nearly full. The summary keeps what
 * its role needs; its instructions are untouched. A compaction that fails leaves the session as it was.
 */
export async function compactIfDue(session: AgentSession): Promise<boolean> {
  const settings = compactions.get(session);
  if (settings === undefined) return false;
  let tokens: number | null | undefined;
  try {
    tokens = session.getContextUsage()?.tokens;
  } catch {
    return false;
  }
  if (tokens === null || tokens === undefined) return false;
  const conversation = tokens - tokensIn(session.systemPrompt ?? "");
  if (conversation < settings.atTokens) return false;
  const agent = agentOf(session);
  const who = agent?.label ?? "the agent";
  reportActivity(`  compacting ${who}'s work: ${thousands(conversation)} tokens of it, past ${thousands(settings.atTokens)}`);
  try {
    const compactStarted = Date.now();
    const result = await session.compact(settings.instructions);
    const usage = result.usage as { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total: number } } | undefined;
    if (usage !== undefined) {
      const spent = { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, cost: usage.cost?.total ?? 0 };
      reportUsage(spent);
      if (agent !== undefined) reportAgent({ label: agent.label, usage: spent });
      reportModelEvent({ kind: "call", ...modelEventOf(session), usage: spent, ms: Date.now() - compactStarted });
    }
    reportModelEvent({ kind: "compaction", ...modelEventOf(session) });
    if (agent !== undefined) reportAgent({ label: agent.label, compactions: 1 });
    reportActivity(`  compacted ${who}'s work${result.estimatedTokensAfter !== undefined ? ` to about ${thousands(result.estimatedTokensAfter)} tokens` : ""}`);
    debugLogOf(session)?.note(
      `compacted: ${result.tokensBefore} tokens before${result.estimatedTokensAfter !== undefined ? `, about ${result.estimatedTokensAfter} after` : ""}`,
    );
    return true;
  } catch (error) {
    reportActivity(`  could not compact ${who}'s work - it goes on as it is: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    return false;
  }
}

export function compactAtFor(cwd: string): number {
  try {
    return readProjectConfig(projectRootOf(cwd)).compactAt ?? DEFAULT_COMPACT_AT;
  } catch {
    return DEFAULT_COMPACT_AT;
  }
}
