// src/prompts/index.ts
// SDK: all exported declarations
declare module "src/prompts/index.ts" {
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
export { formatPrompt } from "src/prompts/prompts.ts";
// :BundledPromptFailure:
// func-id: [inspect-prompts, format-prompts]
export { PromptError } from "src/prompts/prompts.ts";
// :Prompts:
// func-id: supply-rules
export { loadRules } from "src/prompts/rules.ts";
// :EnabledRuleFiles:
// func-id: supply-rules
export { ruleFiles } from "src/prompts/rules.ts";
// :Prompts:
// func-id: supply-rules
export { formatRulesBlock } from "src/prompts/rules.ts";
// :Prompts:
// func-id: describe-toolchains
export { toolchainsBlock } from "src/prompts/toolchains-prompt.ts";
}

// src/prompts/prompts.ts
// SDK: all exported declarations
declare module "src/prompts/prompts.ts" {
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
export const PROMPTS_DIR: string;
// :BundledPromptFailure:
// func-id: [inspect-prompts, format-prompts]
/** A broken core installation or prompt contract cannot be fixed by retrying the agent's work. */
export class PromptError extends Error {
    constructor(cause: unknown);
}
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** What a prompt needs from the code, by name: a text to put in, or a flag that keeps a passage. */
export type PromptValueKind = "text" | "flag";
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** The values a prompt is rendered with. */
export type PromptValues = Readonly<Record<string, string | boolean>>;
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** The prompts of one folder. */
export interface PromptLibrary {
    /** The prompt `name`, rendered with `values`: every value it uses, and none it does not. */
    render(name: string, values?: PromptValues): string;
    /** The values the prompt `name` needs, its partials' with them, by name. */
    values(name: string): ReadonlyMap<string, PromptValueKind>;
    /** The prompts the prompt `name` includes, by name. */
    partials(name: string): string[];
}
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** Read the entire folder once, including partials a rare failure might first use hours later. */
export function promptLibrary(dir: string | URL): PromptLibrary;
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** The prompt `name` in `genome/prompts`, rendered with `values`: every value it uses, and none it does not. */
export function formatPrompt(name: string, values?: PromptValues): string;
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** The values the prompt `name` in `genome/prompts` needs, by name. */
export function promptValues(name: string): ReadonlyMap<string, PromptValueKind>;
// :Prompts:
// func-id: [inspect-prompts, format-prompts]
/** The prompts the prompt `name` in `genome/prompts` includes. */
export function promptPartials(name: string): string[];
}

// src/prompts/rules.ts
// SDK: all exported declarations
declare module "src/prompts/rules.ts" {
// defaults: off=[]
// :EnabledRuleFiles:
// func-id: supply-rules
/** The minimal chat lists the same enabled rules the full prompt loads, without reading their bodies. */
export function ruleFiles(rulesDir: string, off?: readonly string[]): string[];
// defaults: off=[]
// :Prompts:
// func-id: supply-rules
/**
 * The ***plain authoring rules.
 *
 * These are loaded in full into every session's system prompt. They are large - around
 * 40k tokens - and that is the deliberate trade: a rule the model has to decide to go and
 * read is a rule it can skip, and these govern every memento this project writes.
 */
export function loadRules(rulesDir: string, off?: readonly string[]): Array<{
    name: string;
    content: string;
}>;
// :Prompts:
// func-id: supply-rules
/** The block appended to the system prompt. Identical every turn, so it stays cacheable. */
export function formatRulesBlock(rules: Array<{
    name: string;
    content: string;
}>): string;
// :Prompts:
// func-id: supply-rules
export function rulesSummary(rules: Array<{
    name: string;
    content: string;
}>): string;
}

// src/prompts/toolchains-prompt.ts
// SDK: all exported declarations
declare module "src/prompts/toolchains-prompt.ts" {
// :Prompts:
// func-id: describe-toolchains
/**
 * What a memento-writing agent and the conversation are told of this machine before a stack is chosen: the languages it
 * can build now. The agents install nothing, so a stack in a language the machine lacks stops at its first build -
 * offering one is offering a project that cannot be regenerated here until the person installs it.
 */
export function toolchainsBlock(has?: (command: string) => boolean): string;
}
