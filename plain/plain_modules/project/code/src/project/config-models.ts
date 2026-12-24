// :Project:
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

const THINKING_SET = new Set<string>(THINKING_LEVELS);
const ROLE_SET = new Set<string>(AGENT_ROLES);
const CHAT_SIDE_ROLES = new Set<AgentRole>(["chat", "sentinel", "planner"]);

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

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && THINKING_SET.has(value);
}

function stripTurnLimit(choice: RoleChoice | undefined): ModelChoice | undefined {
  if (!choice) return undefined;
  const out: ModelChoice = {};
  if (choice.model !== undefined) out.model = choice.model;
  if (choice.thinking !== undefined) out.thinking = choice.thinking;
  return out.model !== undefined || out.thinking !== undefined ? out : undefined;
}

/**
 * A model choice as the one string every agent is given, in pi's own form: "provider/id", with
 * ":level" when it names how hard to think - ":level" alone for the default model thinking so.
 */
export function formatModelChoice(choice: ModelChoice | undefined): string | undefined {
  if (!choice) return undefined;
  const { model, thinking } = choice;
  if (!model && !thinking) return undefined;
  return `${model ?? ""}${thinking ? `:${thinking}` : ""}`;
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
      return model ? { model, thinking: suffix } : { thinking: suffix };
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
  return model ? { model } : {};
}

/** A choice with what it leaves out taken from the one it inherits from - or that one, when it is not given at all. */
export function inheritModel(
  own: ModelChoice | undefined,
  from: ModelChoice | undefined,
): ModelChoice | undefined {
  if (!own) return from;
  const model = own.model ?? from?.model;
  const thinking = own.thinking ?? from?.thinking;
  const out: ModelChoice = {};
  if (model !== undefined) out.model = model;
  if (thinking !== undefined) out.thinking = thinking;
  return out;
}

/**
 * The three models as they hold: judge-model inherits from the coding model, the coding model from the harness model -
 * `models:` over them: `chat` over harness-model, `coding` over coding-model, and `default` between the harness model
 * and the rest.
 */
export function projectModels(
  config: Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "models">,
): {
  harness?: ModelChoice;
  coding?: ModelChoice;
  judge?: ModelChoice;
} {
  const harness = inheritModel(stripTurnLimit(config.models?.chat), config.harnessModel);
  const coding = inheritModel(
    stripTurnLimit(config.models?.coding),
    inheritModel(config.codingModel, inheritModel(stripTurnLimit(config.models?.default), harness)),
  );
  const codingModelOnly = coding?.model ? { model: coding.model } : undefined;
  const judge = inheritModel(
    config.judgeModel,
    inheritModel(stripTurnLimit(config.models?.default), codingModelOnly),
  );
  return { harness, coding, judge };
}

/** What this model setting itself says, by its /settings key. Nothing inherited, and no role's turn limit. */
export function configuredModel(config: ProjectConfig, key: string): ModelChoice | undefined {
  if (key === "harness-model") return config.harnessModel;
  if (key === "coding-model") return config.codingModel;
  if (key === "judge-model") return config.judgeModel;
  if (key.startsWith("models.")) {
    const role = key.slice("models.".length);
    if (role === "default" || ROLE_SET.has(role)) {
      return stripTurnLimit(config.models?.[role as AgentRole | "default"]);
    }
  }
  return undefined;
}

/**
 * What the config itself says a role runs on - its own entry, the key that names it (judge-model, for the test
 * review), then `default` (the chat's side: the chat's model instead) - or nothing when it says nothing
 * of it, and the role runs on what it is given: the job's model, which the command line and the conversation choose.
 * The coding role always runs on what it is given: its config is already in it (projectModels).
 */
export function roleModel(
  config: Pick<ProjectConfig, "harnessModel" | "judgeModel" | "models">,
  role: AgentRole,
): ModelChoice | undefined {
  if (role === "coding") return undefined;
  const own = stripTurnLimit(config.models?.[role]);
  if (role === "debugger") return own;
  if (CHAT_SIDE_ROLES.has(role)) {
    if (!own) return undefined;
    return inheritModel(own, inheritModel(stripTurnLimit(config.models?.chat), config.harnessModel));
  }
  const fallback =
    role === "test-reviewer"
      ? inheritModel(config.judgeModel, stripTurnLimit(config.models?.default))
      : stripTurnLimit(config.models?.default);
  return inheritModel(own, fallback);
}

/** How long each turn of a role's agents may take, in milliseconds: its own, `default`'s, `turn-limit:`'s - or undefined, the harness's default. */
export function roleTurnLimitMs(
  config: Pick<ProjectConfig, "models" | "turnLimit">,
  role: AgentRole | undefined,
): number | undefined {
  const own = role ? config.models?.[role]?.turnLimit : undefined;
  const seconds = own ?? config.models?.default?.turnLimit ?? config.turnLimit;
  return seconds !== undefined ? seconds * 1000 : undefined;
}

/** A model as the config gives it: a string, or `model:` and `thinking:`. */
export function modelChoice(value: unknown): ModelChoice | undefined {
  if (typeof value === "string") {
    const parsed = parseModelChoice(value);
    return parsed.model !== undefined || parsed.thinking !== undefined ? parsed : undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const model = text(record.model) ?? text(record.name) ?? text(record.ref);
  const thinking = isThinkingLevel(record.thinking) ? record.thinking : undefined;
  if (model === undefined && thinking === undefined) return undefined;
  const out: ModelChoice = {};
  if (model !== undefined) out.model = model;
  if (thinking !== undefined) out.thinking = thinking;
  return out;
}

/** A turn limit in seconds: a whole number, 0 for none. */
export function turnLimitSetting(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

/** `models:` - each role's entry, by its name; `default` for every role not named. */
export function modelsSetting(value: unknown): ProjectConfig["models"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const result: Partial<Record<AgentRole | "default", RoleChoice>> = {};
  let hasEntry = false;
  for (const [rawKey, rawVal] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.replace(/_/g, "-");
    if (key !== "default" && !ROLE_SET.has(key)) continue;
    const choice = modelChoice(rawVal);
    const limit =
      typeof rawVal === "object" && rawVal !== null && !Array.isArray(rawVal)
        ? turnLimitSetting(
            (rawVal as Record<string, unknown>)["turn-limit"] ??
              (rawVal as Record<string, unknown>).turn_limit,
          )
        : undefined;
    if (!choice && limit === undefined) continue;
    const entry: RoleChoice = { ...choice };
    if (limit !== undefined) entry.turnLimit = limit;
    result[key as AgentRole | "default"] = entry;
    hasEntry = true;
  }
  return hasEntry ? result : undefined;
}

/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
export function joinModels(
  project: ProjectConfig["models"],
  own: ProjectConfig["models"],
  options: { chat?: boolean } = {},
): ProjectConfig["models"] {
  if (!project && !own) return undefined;
  const merged: Partial<Record<AgentRole | "default", RoleChoice>> = {};
  if (project) {
    for (const [role, entry] of Object.entries(project)) {
      if (entry) merged[role as AgentRole | "default"] = { ...entry };
    }
  }
  if (own) {
    for (const [role, entry] of Object.entries(own)) {
      if (!entry) continue;
      if (role === "chat" && !options.chat) continue;
      const key = role as AgentRole | "default";
      const base = merged[key];
      const next: RoleChoice = {};
      const model = entry.model ?? base?.model;
      const thinking = entry.thinking ?? base?.thinking;
      const turnLimit = entry.turnLimit ?? base?.turnLimit;
      if (model !== undefined) next.model = model;
      if (thinking !== undefined) next.thinking = thinking;
      if (turnLimit !== undefined) next.turnLimit = turnLimit;
      merged[key] = next;
    }
  }
  return merged;
}
