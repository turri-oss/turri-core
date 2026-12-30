// Model choice parsing, formatting, inheritance and role resolution.
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
import {
  AGENT_ROLES,
  THINKING_LEVELS,
  text,
  type AgentRole,
  type ModelChoice,
  type ProjectConfig,
  type RoleChoice,
  type ThinkingLevel,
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

const THINKING_SET = new Set<string>(THINKING_LEVELS);
const ROLE_SET = new Set<string>(AGENT_ROLES);

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && THINKING_SET.has(value);
}

function modelPartOf(choice: RoleChoice | undefined): ModelChoice | undefined {
  if (!choice) return undefined;
  const result: ModelChoice = {};
  if (choice.model !== undefined) result.model = choice.model;
  if (choice.thinking !== undefined) result.thinking = choice.thinking;
  return result.model !== undefined || result.thinking !== undefined ? result : undefined;
}

/**
 * A model choice as the one string every agent is given, in pi's own form: "provider/id", with
 * ":level" when it names how hard to think - ":level" alone for the default model thinking so.
 */
export function formatModelChoice(choice: ModelChoice | undefined): string | undefined {
  if (!choice) return undefined;
  if (choice.model === undefined && choice.thinking === undefined) return undefined;
  const suffix = choice.thinking !== undefined ? `:${choice.thinking}` : "";
  return `${choice.model ?? ""}${suffix}`;
}

/** A model choice back into its model and thinking level - "provider/id:high", "provider/id", ":high". */
export function parseModelChoice(modelId: string | undefined): ModelChoice {
  const trimmed = text(modelId);
  if (!trimmed) return {};
  const colon = trimmed.lastIndexOf(":");
  if (colon !== -1) {
    const suffix = trimmed.slice(colon + 1);
    if (isThinkingLevel(suffix)) {
      const model = trimmed.slice(0, colon);
      return model.length > 0 ? { model, thinking: suffix } : { thinking: suffix };
    }
  }
  return { model: trimmed };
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
  if (!own) return from;
  const model = own.model ?? from?.model;
  const thinking = own.thinking ?? from?.thinking;
  const result: ModelChoice = {};
  if (model !== undefined) result.model = model;
  if (thinking !== undefined) result.thinking = thinking;
  return result;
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
  const chatRole = modelPartOf(config.models?.chat);
  const codingRole = modelPartOf(config.models?.coding);
  const defaultRole = modelPartOf(config.models?.default);
  const harness = inheritModel(chatRole, config.harnessModel);
  const coding = inheritModel(codingRole, inheritModel(config.codingModel, inheritModel(defaultRole, harness)));
  const codingId = coding?.model !== undefined ? { model: coding.model } : undefined;
  const judge = inheritModel(config.judgeModel, inheritModel(defaultRole, codingId));
  return { harness, coding, judge };
}

/** What this model setting itself says, by its /settings key. Nothing inherited, and no role's turn limit. */
export function configuredModel(config: ProjectConfig, key: string): ModelChoice | undefined {
  if (key === "harness-model") return config.harnessModel;
  if (key === "coding-model") return config.codingModel;
  if (key === "judge-model") return config.judgeModel;
  if (!key.startsWith("models.")) return undefined;
  const role = key.slice("models.".length);
  if (role !== "default" && !ROLE_SET.has(role)) return undefined;
  return modelPartOf(config.models?.[role as AgentRole | "default"]);
}

/**
 * What the config itself says a role runs on - its own entry, the key that names it (judge-model, for the test
 * review), then `default` (the chat's side: the chat's model instead) - or nothing when it says nothing
 * of it, and the role runs on what it is given: the job's model, which the command line and the conversation choose.
 * The coding role always runs on what it is given: its config is already in it (projectModels).
 */
export function roleModel(config: Pick<ProjectConfig, "harnessModel" | "judgeModel" | "models">, role: AgentRole): ModelChoice | undefined {
  if (role === "coding") return undefined;
  const own = modelPartOf(config.models?.[role]);
  if (role === "debugger") return own;
  if (role === "chat" || role === "sentinel" || role === "planner") {
    if (!own) return undefined;
    return inheritModel(own, inheritModel(modelPartOf(config.models?.chat), config.harnessModel));
  }
  const defaultRole = modelPartOf(config.models?.default);
  const fallback = role === "test-reviewer" ? inheritModel(config.judgeModel, defaultRole) : defaultRole;
  return inheritModel(own, fallback);
}

/** How long each turn of a role's agents may take, in milliseconds: its own, `default`'s, `turn-limit:`'s - or undefined, the harness's default. */
export function roleTurnLimitMs(config: Pick<ProjectConfig, "models" | "turnLimit">, role: AgentRole | undefined): number | undefined {
  const seconds = (role ? config.models?.[role]?.turnLimit : undefined) ?? config.models?.default?.turnLimit ?? config.turnLimit;
  return seconds === undefined ? undefined : seconds * 1000;
}

/** A model as the config gives it: a string, or `model:` and `thinking:`. */
export function modelChoice(value: unknown): ModelChoice | undefined {
  if (typeof value === "string") {
    const parsed = parseModelChoice(value);
    return parsed.model !== undefined || parsed.thinking !== undefined ? parsed : undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const obj = value as Record<string, unknown>;
  const model = text(obj.model) ?? text(obj.name) ?? text(obj.ref);
  const thinking = isThinkingLevel(obj.thinking) ? obj.thinking : undefined;
  if (model === undefined && thinking === undefined) return undefined;
  const result: ModelChoice = {};
  if (model !== undefined) result.model = model;
  if (thinking !== undefined) result.thinking = thinking;
  return result;
}

/** A turn limit in seconds: a whole number, 0 for none. */
export function turnLimitSetting(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

/** `models:` - each role's entry, by its name; `default` for every role not named. */
export function modelsSetting(value: unknown): ProjectConfig["models"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const result: Partial<Record<AgentRole | "default", RoleChoice>> = {};
  for (const [rawKey, entry] of Object.entries(value as Record<string, unknown>)) {
    const role = rawKey.replace(/_/g, "-");
    if (role !== "default" && !ROLE_SET.has(role)) continue;
    const choice = modelChoice(entry);
    const rawLimit =
      entry && typeof entry === "object" && !Array.isArray(entry)
        ? ((entry as Record<string, unknown>)["turn-limit"] ?? (entry as Record<string, unknown>)["turn_limit"])
        : undefined;
    const limit = turnLimitSetting(rawLimit);
    if (!choice && limit === undefined) continue;
    const merged: RoleChoice = { ...choice };
    if (limit !== undefined) merged.turnLimit = limit;
    result[role as AgentRole | "default"] = merged;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
function mergeRoleEntry(base: RoleChoice | undefined, own: RoleChoice): RoleChoice {
  const merged: RoleChoice = {};
  const model = own.model ?? base?.model;
  const thinking = own.thinking ?? base?.thinking;
  const turnLimit = own.turnLimit ?? base?.turnLimit;
  if (model !== undefined) merged.model = model;
  if (thinking !== undefined) merged.thinking = thinking;
  if (turnLimit !== undefined) merged.turnLimit = turnLimit;
  return merged;
}

/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
export function joinModels(project: ProjectConfig["models"], own: ProjectConfig["models"], options: { chat?: boolean } = {}): ProjectConfig["models"] {
  if (!project && !own) return undefined;
  const result: Partial<Record<AgentRole | "default", RoleChoice>> = {};
  for (const [role, entry] of Object.entries(project ?? {})) {
    if (entry) result[role as AgentRole | "default"] = { ...entry };
  }
  for (const [role, entry] of Object.entries(own ?? {})) {
    if (!entry || (role === "chat" && !options.chat)) continue;
    const key = role as AgentRole | "default";
    result[key] = mergeRoleEntry(result[key], entry);
  }
  return result;
}
