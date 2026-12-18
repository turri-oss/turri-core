import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";

/** A headless tool call without a live pi session. Fail if the tool starts needing one. */
export function toolContext(cwd: string): ExtensionToolContext {
  function unavailable(): never {
    throw new Error("This tool test has no pi session");
  }
  return {
    cwd,
    mode: "print",
    hasUI: false,
    get ui() {
      return unavailable();
    },
    get sessionManager() {
      return unavailable();
    },
    get modelRegistry() {
      return unavailable();
    },
    model: undefined,
    scopedModels: [],
    signal: undefined,
    tools: [],
    isIdle: () => true,
    isProjectTrusted: () => false,
    hasPendingMessages: () => false,
    getContextUsage: () => undefined,
    abort: unavailable,
    compact: unavailable,
    executeTool: unavailable,
    getSystemPrompt: unavailable,
    shutdown: unavailable,
  };
}
