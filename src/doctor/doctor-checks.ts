/**
 * What doctor is asked - the project, whether to ask its models, models of the caller's own. Kept apart from the checks
 * (setup.ts), so importing this module loads no pi until doctor runs.
 */
import { configOverrides, hasProjectConfig, parseModelChoice, type ProjectConfig } from "../project/index.ts";

/** Models doctor checks in place of the config's - named on a command line - as provider/model-id[:thinking]. */
export interface DoctorModels {
  harnessModel?: string;
  codingModel?: string;
  judgeModel?: string;
}

export interface DoctorOptions {
  /** The project to check. Without it, only the machine. */
  dir?: string;
  /** Ask each model the project's config names for a word - a request a model, which costs money. Off by default. */
  models?: boolean;
  /**
   * Models of the caller's own, checked in place of the config's - as a session's overrides are read, a role's own
   * `models:` entry still winning - and asked, with `models`. Their AWS region is worked out with the config's.
   */
  overrides?: DoctorModels;
  /** The environment whose PATH is looked in - bash, git, the sandbox, the toolchains, what the testing scripts run. */
  env?: NodeJS.ProcessEnv;
}

/** Whether doctor asks the models: asked to, and a config that names them - or a session's own models in the project. */
export function asksModels(options: DoctorOptions): options is DoctorOptions & { dir: string } {
  if (options.models !== true || options.dir === undefined) return false;
  const given = { ...configOverrides(options.dir), ...modelChoices(options.overrides ?? {}) };
  return hasProjectConfig(options.dir) || given.harnessModel !== undefined || given.codingModel !== undefined || given.judgeModel !== undefined;
}

/** The models given, as the config's keys hold them. */
export function modelChoices(given: DoctorModels): Partial<Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel">> {
  const choice = (modelId: string | undefined) => (modelId !== undefined && modelId.trim() !== "" ? parseModelChoice(modelId.trim()) : undefined);
  const [harnessModel, codingModel, judgeModel] = [choice(given.harnessModel), choice(given.codingModel), choice(given.judgeModel)];
  return {
    ...(harnessModel !== undefined ? { harnessModel } : {}),
    ...(codingModel !== undefined ? { codingModel } : {}),
    ...(judgeModel !== undefined ? { judgeModel } : {}),
  };
}

/** The supplied model choices. */
export function specsOf(given: DoctorModels): string[] {
  return Object.values(modelChoices(given)).flatMap((choice) => (choice?.model !== undefined ? [choice.model] : []));
}
