import { renderPrompt } from "../project/index.ts";

/**
 * Starting a project from the conversation: the person says what they want built - "create a small server in Java
 * Spring Boot" - and the chat writes the ***plain itself, here, with no skill, regenerating from the first functional spec.
 */
export const NEW_PROJECT = renderPrompt("chat/new-project");

/**
 * Bringing an existing codebase under ***plain: the person starts /capture, never the chat's agent - it turns conformance
 * tests on in the project it writes - and the chat's agent then does the capture.
 */
export const CAPTURE_HINT = renderPrompt("chat/new-project-capture");
