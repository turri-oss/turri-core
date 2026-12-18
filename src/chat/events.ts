import type { ModelEvent } from "../context/index.ts";
import type { ChatEntry } from "./chat-entries.ts";
import type { ModelOutOfReach } from "./chat-model.ts";
import type { CaptureProgress } from "../capture/index.ts";

/** A foreground skill's position. A view chooses its own width, colours and animation. */
export interface SkillProgress {
  skill: string;
  phases: readonly string[];
  /** Zero based; -1 until the first step starts. */
  current: number;
  attempt: number;
  about?: string;
}

export type SessionEvent =
  | { type: "orphansStopped"; count: number }
  | { type: "incident"; event: ModelEvent; text: string }
  | { type: "agentCost"; role?: string; cost: number; total: number }
  | { type: "skillProgress"; chat: string; progress: SkillProgress | null }
  | { type: "captureProgress"; chat: string; progress: CaptureProgress | null }
  | { type: "captureDone"; chat: string; root: string; plainDir: string; summary: string; report: string; what?: string }
  | { type: "entry"; chat: string; entry: ChatEntry }
  /** What turri says to the person, outside any chat's transcript: in the chat shown, as pi says what an extension says. */
  | { type: "notification"; chat?: string; text: string; level: "info" | "warning" | "error" }
  /** A person's chat cannot be on harness-model now, or can again: null. */
  | { type: "outOfReach"; chat: string; outOfReach: ModelOutOfReach | null };

/** An observer that has lost its window must not interrupt a skill or prevent a chat from opening. */
export function emitSessionEvent(host: { onEvent?(event: SessionEvent): void }, event: SessionEvent): void {
  try {
    host.onEvent?.(event);
  } catch {
    /* observation only */
  }
}
