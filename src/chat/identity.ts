import { renderPrompt } from "../project/index.ts";

/**
 * Who the conversation's agent is: turri, and what it does - first, so it speaks as turri, in the first person. Where
 * the person watches the work is the front end's surface, in its own words; without one, no view is named.
 */
export function conversationIdentity(surface?: string): string {
  const text = surface?.trim() ?? "";
  return renderPrompt("chat/identity", { hosted: text !== "", surface: text });
}

/** turri as the terminal runs it. */
export const TURRI_IDENTITY = conversationIdentity();
