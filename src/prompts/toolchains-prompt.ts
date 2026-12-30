// Toolchain availability guidance block for memento-writing agents and chat.
// func-id: describe-toolchains
import { languagesOnMachine } from "../system/index.ts";
import { formatPrompt } from "./prompts.ts";

function formatLanguageList(items: Array<{ language: string; commands: string[] }>): string {
  return items.map((item) => `${item.language} (${item.commands.join(", ")})`).join(", ");
}

/**
 * What a memento-writing agent and the conversation are told of this machine before a stack is chosen: the languages it
 * can build now. The agents install nothing, so a stack in a language the machine lacks stops at its first build -
 * offering one is offering a project that cannot be regenerated here until the person installs it.
 */
export function toolchainsBlock(has?: (command: string) => boolean): string {
  const { ready, missing } = languagesOnMachine(has);
  return formatPrompt("agent/toolchains", {
    anyReady: ready.length > 0,
    ready: formatLanguageList(ready),
    anyMissing: missing.length > 0,
    missing: formatLanguageList(missing),
  });
}
