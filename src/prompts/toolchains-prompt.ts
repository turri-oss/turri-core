import { languagesOnMachine, type STDLIB_LANGUAGES } from "../system/index.ts";
import { formatPrompt } from "./prompts.ts";

/**
 * What a memento-writing agent and the conversation are told of this machine before a stack is chosen: the languages it
 * can build now. The agents install nothing, so a stack in a language the machine lacks stops at its first build -
 * offering one is offering a project that cannot be regenerated here until the person installs it.
 */
export function toolchainsBlock(has?: (command: string) => boolean): string {
  const { ready, missing } = languagesOnMachine(has);
  const named = (entries: typeof STDLIB_LANGUAGES) => entries.map(({ language, commands }) => `${language} (${commands.join(", ")})`).join(", ");
  return formatPrompt("agent/toolchains", { anyReady: ready.length > 0, ready: named(ready), anyMissing: missing.length > 0, missing: named(missing) });
}
