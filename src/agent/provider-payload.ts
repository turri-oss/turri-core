import type { AgentSession } from "@earendil-works/pi-coding-agent";

/** pi's thinking levels as the reasoning effort OpenAI's models on Bedrock take. */
const BEDROCK_OPENAI_EFFORT: Record<string, string> = { off: "none", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "xhigh" };

/**
 * OpenAI's models on Bedrock are sent the session's thinking level as their reasoning effort - pi sends none for a
 * model that is not Anthropic's, and they would think at their own default whatever the config said.
 */
export function sendReasoningEffort(session: AgentSession): void {
  const agent = session.agent as { onPayload?: (payload: unknown, model: unknown) => unknown };
  const before = agent.onPayload;
  agent.onPayload = async (payload: unknown, model: unknown) => withReasoningEffort((await before?.(payload, model)) ?? payload, model, session.thinkingLevel);
}

/**
 * A model with its prompt cache's lifetimes. pi knows them for Anthropic's own Claude models - 5 minutes, an hour on
 * long retention - not for the same models on Bedrock, whose caches live as long; and pi keeps a cache warm only for a
 * model whose lifetime it knows. Given them, a conversation that waits on its tools - a chat on its sub-agents, an agent
 * on a long test run - keeps its cache warm instead of writing it all again when it goes on.
 */
export function withCacheLifetimes<T extends { api?: string; id: string; promptCache?: unknown }>(model: T): T {
  if (model.promptCache !== undefined || model.api !== "bedrock-converse-stream" || !/anthropic\.claude/i.test(model.id)) return model;
  return { ...model, promptCache: { short: 300, long: 3600 } };
}

/** Its requests with a second cache point in the system prompt, before `own` (withSharedCachePoint). */
export function shareCachedPrefix(session: AgentSession, own: string): void {
  const agent = session.agent as { onPayload?: (payload: unknown, model: unknown) => unknown };
  const before = agent.onPayload;
  agent.onPayload = async (payload: unknown, model: unknown) => withSharedCachePoint((await before?.(payload, model)) ?? payload, own);
}

/** The most cache points a request may mark - Bedrock's and Anthropic's limit. */
const MAX_CACHE_POINTS = 4;

/**
 * A provider request with a second cache point in its system prompt: after what agents of a kind share - pi's prompt and
 * the ***plain rules - and before `own`, what is the agent's own - its sandbox, its task, its folder. pi marks one, at
 * the end of the system prompt, so agents whose prompts differ only at the end share nothing; with this one the shared
 * part is written to the cache once and read by each agent after it. Bedrock's and Anthropic's requests; any other, or
 * one with no room for another cache point, is left as it is.
 */
export function withSharedCachePoint(payload: unknown, own: string): unknown {
  const marker = own.slice(0, 200);
  if (marker.trim() === "" || payload === null || typeof payload !== "object") return payload;
  const request = payload as { system?: unknown };
  if (!Array.isArray(request.system)) return payload;
  const system = request.system as Array<Record<string, unknown>>;
  const at = system.findIndex((block) => typeof block.text === "string" && block.text.indexOf(marker) > 0);
  if (at === -1) return payload;
  const block = system[at]!;
  const text = block.text as string;
  const cut = text.indexOf(marker);
  const json = JSON.stringify(payload);
  const count = (key: string) => json.split(`"${key}"`).length - 1;
  let parts: Array<Record<string, unknown>>;
  if (block.type === "text") {
    // Anthropic's Messages: a text block carries its own cache_control.
    if (block.cache_control === undefined || count("cache_control") >= MAX_CACHE_POINTS) return payload;
    parts = [
      { ...block, text: text.slice(0, cut) },
      { ...block, text: text.slice(cut) },
    ];
  } else {
    // Bedrock's Converse: text blocks, then { cachePoint }.
    const point = system.find((each) => each.cachePoint !== undefined);
    if (point === undefined || count("cachePoint") >= MAX_CACHE_POINTS) return payload;
    parts = [{ ...block, text: text.slice(0, cut) }, { cachePoint: point.cachePoint }, { ...block, text: text.slice(cut) }];
  }
  return { ...request, system: [...system.slice(0, at), ...parts, ...system.slice(at + 1)] };
}

/** A provider request with its thinking level sent as reasoning effort, where the model takes one turri sends itself. */
export function withReasoningEffort(payload: unknown, model: unknown, thinkingLevel: string | undefined): unknown {
  const m = model as { api?: string; id?: string; reasoning?: boolean } | undefined;
  const effort = BEDROCK_OPENAI_EFFORT[thinkingLevel ?? ""];
  if (m?.api !== "bedrock-converse-stream" || m.reasoning !== true || !/(^|\.)openai\./.test(m.id ?? "") || effort === undefined) return payload;
  if (payload === null || typeof payload !== "object") return payload;
  const input = payload as { additionalModelRequestFields?: Record<string, unknown> };
  return { ...input, additionalModelRequestFields: { ...(input.additionalModelRequestFields ?? {}), reasoning: { effort } } };
}
