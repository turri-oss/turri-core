import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { AgentRole } from "../project/index.ts";
import { reportModelEvent } from "../context/index.ts";

/** Why turri itself ended a session's turn under way: the abort that comes back is its own, not the provider failing. */
const harnessStops = new WeakMap<AgentSession, string>();

/**
 * End the agent's turn, turri's own doing - it is going round in a circle, its time is up. The turn ends as any turn
 * does: what the agent said stands, and the harness goes on from there. Never a provider error.
 */
export function stopTurn(session: AgentSession | undefined, reason: string): void {
  if (session === undefined || harnessStops.has(session)) return;
  harnessStops.set(session, reason);
  reportModelEvent({ kind: "stopped", ...modelEventOf(session), reason });
  void session.abort();
}

/** Consume the reason once: a later turn on the same session starts clean. */
export function takeStopReason(session: AgentSession): string | undefined {
  const reason = harnessStops.get(session);
  harnessStops.delete(session);
  return reason;
}

export function isTurnStopped(session: AgentSession): boolean {
  return harnessStops.has(session);
}

/** Which agent a session is, and what it runs on - for its transcript entries. */
const agentLabels = new WeakMap<object, { label: string; model?: string }>();

/** Each agent's role, to say on its activity lines which agent did what. */
const agentRoles = new WeakMap<object, AgentRole>();

function sessionModel(session: AgentSession): string | undefined {
  const { model, thinkingLevel } = session;
  return model && `${model.provider}/${model.id}${thinkingLevel ? `:${thinkingLevel}` : ""}`;
}

export function identifyAgent(session: AgentSession, label?: string, role?: AgentRole): void {
  if (role !== undefined) agentRoles.set(session, role);
  if (label !== undefined) agentLabels.set(session, { label, model: sessionModel(session) });
}

export function roleOf(session: AgentSession) {
  return agentRoles.get(session);
}

export function agentOf(session: object): { label: string; model?: string } | undefined {
  return agentLabels.get(session);
}

/** Who a model event is from: the agent's model as it runs now, its role and its label - an agent with no label too. */
export function modelEventOf(session: AgentSession): { model?: string; role?: string; label?: string } {
  const agent = agentOf(session);
  const role = agentRoles.get(session);
  const model = sessionModel(session) ?? agent?.model;
  return { ...(model !== undefined ? { model } : {}), ...(role !== undefined ? { role } : {}), ...(agent !== undefined ? { label: agent.label } : {}) };
}
