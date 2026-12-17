/**
 * `@turri-dev/core/project`: a project on disk, with no session open - its modules checked in it, its config read, its
 * settings' catalogue and edits, a project's first config (`initConfig`) and login's questions of which models it runs on (`askLogin`), how far its modules are built and what drifted, their history, the
 * ledger of what turri did, the chats of its last run, capturing an existing codebase into ***plain, and launching its
 * code on its own - and where turri opens from the folder it is started in (`openProject`).
 */
import { join } from "node:path";
import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import { projectStanding as standing, readDrift, type ModuleStanding } from "../pulses/index.ts";
export { readDrift };
export { launchModule } from "../launch/index.ts";

/** How far each module is built and conformed, and what drifted, read from disk - a session's `work.standing` knows its live work too. */
export function projectStanding(projectDir: string, files?: string[]): ModuleStanding[] {
  return standing(projectDir, files !== undefined ? { files } : {});
}

/** The conversations pi has saved for the project, including ones not open in a chat. */
export async function savedChatFiles(cwd: string, sessionDir?: string): Promise<string[]> {
  return (await SessionManager.list(cwd, sessionDir)).map((session) => session.path);
}

/** Where pi keeps the credentials of the providers signed in to. */
export function credentialsFile(agentDir = getAgentDir()): string {
  return join(agentDir, "auth.json");
}

export { projectFiles, type ProjectFiles, type ProjectTestPlainFile } from "../project/index.ts";
export { AGENT_ROLES, CONFIG_FILE, commandTimeoutMs, configFilesOf, configForSpec, configLines, configuredModel, debugMode, DEFAULT_COMMAND_TIMEOUT_S, DEFAULT_TEST_DIR, globalConfigDir, globalConfigFile, hasProjectConfig, shownGlobalConfigFile, moduleConfigsOf, readProjectConfig, skillModel, testDirOf, type AgentRole, type ConfigLine, type ConfigLineKind, type ProjectConfig, type PulseMode, type RoleChoice, type SentinelSetting, type ThinkingLevel } from "../project/index.ts";
export { configSettings, EFFECT_TEXT, overriddenBy, readConfigText, readGlobalConfigText, readSetting, settingTakes, type Effect, type ModelRole, type Setting, type SettingKey, type SettingKind, type SettingValues } from "../project/index.ts";
export { globalModels, initConfig, PLAIN_PAINT, signInHelp, type InitConfigOptions, type InitConfigResult, type ModelPair, type Paint } from "../models/index.ts";
export { askLogin, loginContext, modelsNamedIn, providersOf, type LoginAnswer, type LoginChoice, type LoginContext, type LoginGiven, type LoginQuestions } from "../models/index.ts";
export { MODULES_DIR, projectDirOf, turriDirOf } from "../project/index.ts";
export { openProject, PROJECT_FOLDER, projectPlaceFor, type OpenedProject, type OpenProjectOptions, type ProjectFound, type ProjectPlace } from "../models/index.ts";
export { defaultParallelJobs } from "../pulses/index.ts";
export { describeDrift, describeModules, type DriftReport } from "../pulses/index.ts";
import { historyLog as codeHistoryLog, historyShow as codeHistoryShow } from "../project/index.ts";
import { defaultBuildDir } from "../project/index.ts";

/**
 * A module's lineage, newest first: each commit of its code and tests - when, and what it was regenerated from - one a
 * line, the last `limit` (30). `cwd`: the project's folder, the process's by default. Says so when there is none yet.
 */
export function historyLog(module: string, options: { cwd?: string; limit?: number } = {}): string {
  return codeHistoryLog(defaultBuildDir(module, options.cwd), options.limit);
}

/** One commit of a module's lineage in full: what it says, the files it changed, and how. */
export function historyShow(module: string, commit: string, options: { cwd?: string } = {}): string {
  return codeHistoryShow(defaultBuildDir(module, options.cwd), commit);
}
export { lastRun, type ChatRecord, type RunRecord } from "../chat/index.ts";
export { ledgerDir, readLedger, type AgentRef, type LedgerEntry, type LedgerEvent, type LedgerKind, type LedgerQuery } from "../ledger/index.ts";
export { asJob, describePulseView, describeRuns, earlierPulses, ledgerProjects, pulseView, runViews, type PulseView, type RunView } from "../pulses/index.ts";
export { exportCode, type ExportResult } from "../pulses/index.ts";
export { checkModule, checkModules } from "../project/index.ts";
export type { ModuleStanding } from "../pulses/index.ts";
