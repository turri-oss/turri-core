import {
  type AgentRole,
  type RoleChoice,
  type ThinkingLevel,
  type ModelChoice,
  THINKING_LEVELS,
  type ProjectConfig,
  CONFIG_KEYS,
  AGENT_ROLES,
  text,
} from "./config-schema.ts";

/**
 * How hard each role thinks when nothing names a level - not the config's `models:`, nor a `:level` on the model it is
 * given. The agents that do the work - write the code and the tests, launch - think little: they work from a
 * memento that leaves little to guess, and every turn of theirs is many. The ones that judge - review, weigh, plan, find a
 * cause - think more: a wrong call there costs pulses. The conversation keeps its own level, pi's.
 */
export const ROLE_THINKING: Partial<Record<AgentRole, ThinkingLevel>> = {
  coding: "low",
  conformance: "low",
  launch: "low",
  reviewer: "medium",
  "test-reviewer": "medium",
  arbiter: "medium",
  debugger: "medium",
  planner: "medium",
  diagnosis: "medium",
};

/** The roles on the conversation's side: without their own entry they take the chat's model, not `default`. */
// The launch is not: it follows steps - a script, a start command - and runs on the coding model, thinking low. Nor
// is the diagnosis: a post-mortem of a job that failed, read by the person - it runs on the coding model, thinking medium.
const CHAT_SIDE: readonly AgentRole[] = ["chat", "sentinel", "planner"];

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

/**
 * A model choice as the one string every agent is given, in pi's own form: "provider/id", with
 * ":level" when it names how hard to think - ":level" alone for the default model thinking so.
 */
export function formatModelChoice(choice: ModelChoice | undefined): string | undefined {
  if (choice === undefined || (choice.model === undefined && choice.thinking === undefined)) return undefined;
  return `${choice.model ?? ""}${choice.thinking !== undefined ? `:${choice.thinking}` : ""}`;
}

/** A model choice back into its model and thinking level - "provider/id:high", "provider/id", ":high". */
export function parseModelChoice(modelId: string | undefined): ModelChoice {
  const given = modelId?.trim() ?? "";
  if (given === "") return {};
  const colon = given.lastIndexOf(":");
  const level = colon === -1 ? undefined : given.slice(colon + 1);
  if (colon !== -1 && isThinkingLevel(level)) {
    const model = given.slice(0, colon);
    return { ...(model !== "" ? { model } : {}), thinking: level };
  }
  return { model: given };
}

/**
 * A model choice's model alone, its thinking left behind: what a judging role falls back on when it runs on the coding
 * model - the model, not how hard the coding agent was told to think. Its role's level (ROLE_THINKING) applies instead.
 */
export function modelOnly(modelId: string | undefined): ModelChoice {
  const { model } = parseModelChoice(modelId);
  return model !== undefined ? { model } : {};
}

/** A choice with what it leaves out taken from the one it inherits from - or that one, when it is not given at all. */
export function inheritModel(own: ModelChoice | undefined, from: ModelChoice | undefined): ModelChoice | undefined {
  if (own === undefined) return from;
  const model = own.model ?? from?.model;
  const thinking = own.thinking ?? from?.thinking;
  return { ...(model !== undefined ? { model } : {}), ...(thinking !== undefined ? { thinking } : {}) };
}

/**
 * The three models as they hold: judge-model inherits from the coding model, the coding model from the harness model -
 * `models:` over them: `chat` over harness-model, `coding` over coding-model, and `default` between the harness model
 * and the rest.
 */
export function projectModels(config: Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "models">): {
  harness?: ModelChoice;
  coding?: ModelChoice;
  judge?: ModelChoice;
} {
  const models = config.models ?? {};
  const harness = inheritModel(choiceOf(models.chat), config.harnessModel);
  const coding = inheritModel(choiceOf(models.coding), inheritModel(config.codingModel, inheritModel(choiceOf(models.default), harness)));
  // judge-model falls back on the coding model, not on how hard it thinks: a reviewing role thinks as ROLE_THINKING has it.
  const codingModel = coding?.model !== undefined ? { model: coding.model } : undefined;
  return { harness, coding, judge: inheritModel(config.judgeModel, inheritModel(choiceOf(models.default), codingModel)) };
}

/** A role entry's model and thinking alone. */
function choiceOf(entry: RoleChoice | undefined): ModelChoice | undefined {
  if (entry === undefined || (entry.model === undefined && entry.thinking === undefined)) return undefined;
  return { ...(entry.model !== undefined ? { model: entry.model } : {}), ...(entry.thinking !== undefined ? { thinking: entry.thinking } : {}) };
}

/** What this model setting itself says, by its /settings key. Nothing inherited, and no role's turn limit. */
export function configuredModel(config: ProjectConfig, key: string): ModelChoice | undefined {
  if (key === CONFIG_KEYS.harnessModel) return config.harnessModel;
  if (key === CONFIG_KEYS.codingModel) return config.codingModel;
  if (key === CONFIG_KEYS.judgeModel) return config.judgeModel;
  if (!key.startsWith("models.")) return undefined;
  const role = key.slice("models.".length);
  const name = role === "default" ? role : AGENT_ROLES.find((candidate) => candidate === role);
  return name === undefined ? undefined : choiceOf(config.models?.[name]);
}

/**
 * What the config itself says a role runs on - its own entry, the key that names it (judge-model, for the test
 * review), then `default` (the chat's side: the chat's model instead) - or nothing when it says nothing
 * of it, and the role runs on what it is given: the job's model, which the command line and the conversation choose.
 * The coding role always runs on what it is given: its config is already in it (projectModels).
 */
export function roleModel(config: Pick<ProjectConfig, "harnessModel" | "judgeModel" | "models">, role: AgentRole): ModelChoice | undefined {
  if (role === "coding") return undefined;
  const models = config.models ?? {};
  const own = choiceOf(models[role]);
  // The debugger looks at the coding agent's failure: without its own entry it runs on the model it is given - a stronger one.
  if (role === "debugger") return own;
  if (CHAT_SIDE.includes(role)) return own === undefined ? undefined : inheritModel(own, inheritModel(choiceOf(models.chat), config.harnessModel));
  // The test review runs on judge-model, its own entry over it.
  const legacy = role === "test-reviewer" ? config.judgeModel : undefined;
  return inheritModel(own, inheritModel(legacy, choiceOf(models.default)));
}

/** How long each turn of a role's agents may take, in milliseconds: its own, `default`'s, `turn-limit:`'s - or undefined, the harness's default. */
export function roleTurnLimitMs(config: Pick<ProjectConfig, "models" | "turnLimit">, role: AgentRole | undefined): number | undefined {
  const models = config.models ?? {};
  const seconds = (role !== undefined ? models[role]?.turnLimit : undefined) ?? models.default?.turnLimit ?? config.turnLimit;
  return seconds !== undefined ? seconds * 1000 : undefined;
}

/** A model as the config gives it: a string, or `model:` and `thinking:`. */
export function modelChoice(value: unknown): ModelChoice | undefined {
  if (typeof value === "string") return text(value) !== undefined ? parseModelChoice(value) : undefined;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const model = text(raw.model) ?? text(raw.name) ?? text(raw.ref);
  const thinking = isThinkingLevel(raw.thinking) ? raw.thinking : undefined;
  if (model === undefined && thinking === undefined) return undefined;
  return { ...(model !== undefined ? { model } : {}), ...(thinking !== undefined ? { thinking } : {}) };
}

/** A role's entry under `models:`: a model string, or `model:`, `thinking:` and `turn-limit:`. */
function roleChoice(value: unknown): RoleChoice | undefined {
  const choice = modelChoice(value);
  const raw = value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const turnLimit = turnLimitSetting(raw["turn-limit"] ?? raw.turn_limit);
  if (choice === undefined && turnLimit === undefined) return undefined;
  return { ...(choice ?? {}), ...(turnLimit !== undefined ? { turnLimit } : {}) };
}

/** A turn limit in seconds: a whole number, 0 for none. */
export function turnLimitSetting(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

/** `models:` - each role's entry, by its name; `default` for every role not named. */
export function modelsSetting(value: unknown): ProjectConfig["models"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const models: NonNullable<ProjectConfig["models"]> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const name = key.replace(/_/g, "-");
    if (name !== "default" && !(AGENT_ROLES as readonly string[]).includes(name)) continue;
    const choice = roleChoice(entry);
    if (choice !== undefined) models[name as AgentRole | "default"] = choice;
  }
  return Object.keys(models).length > 0 ? models : undefined;
}

/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
export function joinModels(project: ProjectConfig["models"], own: ProjectConfig["models"], options: { chat?: boolean } = {}): ProjectConfig["models"] {
  if (own === undefined) return project;
  const joined: NonNullable<ProjectConfig["models"]> = { ...(project ?? {}) };
  for (const [role, entry] of Object.entries(own) as Array<[AgentRole | "default", RoleChoice]>) {
    // A module's file never sets the conversation's model; a project's, over the global config, does.
    if (role === "chat" && options.chat !== true) continue;
    const base = project?.[role];
    const choice = inheritModel(choiceOf(entry), choiceOf(base));
    const turnLimit = entry.turnLimit ?? base?.turnLimit;
    joined[role] = { ...(choice ?? {}), ...(turnLimit !== undefined ? { turnLimit } : {}) };
  }
  return joined;
}
