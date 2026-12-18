export { agentShell, type AgentShell } from "./agent-shell.ts";
export { machineChange, machineChangeReason, runsBuiltCode, writesPlain } from "./command-check.ts";
export { conversationCommand, conversationSettled, conversationWriting } from "./conversation-writes.ts";
export { credentialRefusal, isCredentialFile } from "./credentials.ts";
export {
  checkAgainstScript,
  describeEnvironmentError,
  ENVIRONMENT_ERROR_TOOL,
  EnvironmentError,
  historyError,
  missingCredentials,
  missingToolchainError,
  runEnvironmentError,
  sandboxGapOf,
  scriptFaultError,
  timeLimitError,
  toolchainError,
  type EnvironmentReport,
  type EnvironmentScriptRun,
  type ReportVerdict,
} from "./environment-error.ts";
export {
  sandboxAvailable,
  sandboxSummary,
  sandboxWithAsync,
  type SandboxSummary,
  type Wall,
} from "./os-sandbox.ts";
export {
  anotherPulseIn,
  COMMAND_TIMEOUT_MS,
  isRunning,
  MAX_COMMAND_TIMEOUT_MS,
  runCommand,
  startInBackground,
  stopGroup,
  sweepOrphanedGroups,
  withPulse,
} from "./shell.ts";
export { changedKeys, CONFIG_FILE_NAME, projectTooling, TOOLING_CONFIG_KEYS } from "./tooling.ts";
