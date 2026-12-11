/**
 * `@turri-dev/core`: turri's session, for any front end - its chats, work, launches, notices, sentinel, settings and
 * skills, the events it emits, and the data they carry; with turri's own words for that data, where a front end shows
 * them. Reading a project on disk without a session is `/project`; the ***plain language is `/plain`; models and
 * sign-in are `/models`; the machine is `/system`.
 */
export {
  createTurri,
  type Chat,
  type ExternalSessions,
  type Frontend,
  type HaltTarget,
  type LaunchOptions,
  type ManagedSessions,
  type NoSessions,
  type Question,
  type RevealTarget,
  type SessionOverrides,
  type SessionRequest,
  type SkillGate,
  type SkillInfo,
  type SkillReport,
  type SkillResult,
  type SkillStep,
  type SkillRunOptions,
  type Turri,
  type TurriEvent,
  type TurriEventMap,
  type TurriEventType,
  type TurriFailure,
  type FailurePlace,
  type TurriOptions,
  type WorkStatus,
} from "../session/index.ts";
export { isTurriError, TurriError, type MissingTestingSteps, type TurriErrorCode } from "../project/index.ts";
export type { TestingStep } from "../project/index.ts";
export type { ClientInfo } from "../project/index.ts";
export type { ProjectFiles, ProjectTestPlainFile } from "../project/index.ts";
export type { ModelOutOfReach } from "../chat/index.ts";
export { MAX_CHATS, type ChatInfo, type ChatStatus } from "../chat/index.ts";
export type { RunRecord } from "../chat/index.ts";
export {
  BANNER_ENTRY,
  CAPTURE_MESSAGE,
  CAPTURE_REPORT_MESSAGE,
  COMMAND_OUTCOME,
  CONCLUDED_ENTRY,
  HISTORY_ENTRY,
  INTERVIEW_ENTRY,
  JOB_ENTRY,
  JOB_LANDED_MESSAGE,
  JOBS_LIST_ENTRY,
  LAUNCH_MESSAGE,
  MILESTONE_ENTRY,
  NOTICE_ANSWER_MESSAGE,
  NOTICE_ENTRY,
  NOTICE_OVER_ENTRY,
  PULSE_CHECKPOINT_MESSAGE,
  SENTINEL_CHECK_MESSAGE,
  SENTINEL_PULSE_MESSAGE,
  SENTINEL_RESUME_MESSAGE,
  SIDE_ENTRY,
  SKILL_MESSAGE_ENTRY,
  SKILL_RUN_ENTRY,
  SPEC_CONFLICT_MESSAGE,
  VERSION_ENTRY,
  isChatEntry,
  isChatEntryOf,
  type BannerData,
  type ChatEntry,
  type ChatEntryMap,
  type ChatEntryOf,
  type ChatEntryType,
  type ChatMessageMap,
  type ChatMessageOf,
  type CommandOutcome,
  type Exchange,
  type JobAnnouncement,
} from "../chat/index.ts";
export type { SkillProgress } from "../chat/index.ts";
export type { CaptureProgress, CapturePhase } from "../capture/index.ts";
export type { SubagentRun, SubagentStatus } from "../capture/index.ts";
export type { SessionSpending } from "../chat/index.ts";
export { SENTINEL, SENTINEL_START, type Conclusion, type Notice, type NoticeAction, type NoticeAnswer, type NoticeSeverity, type NoticeState, type SentinelCheck } from "../sentinel/index.ts";
export type { CheckRequest } from "../sentinel/index.ts";
export { launchText, type Launch, type LaunchStatus, type LaunchStopped } from "../launch/index.ts";
export { formatDuration, pulseName, type Job, type JobDetails, type PulseCases, type PulseSpec } from "../pulses/index.ts";
export type { ScriptRepair } from "../review/index.ts";
export { didNotPass, pulseCost } from "../pulses/index.ts";
export { describeAgents, describeUsage, type ModelEvent, type TranscriptEntry } from "../ledger/index.ts";
export type { SpecGap } from "../agent/index.ts";
export type { DriftReport, ModuleStatus, PlannedPulse } from "../pulses/index.ts";
export type { ModuleStanding } from "../pulses/index.ts";
export type { ModuleState } from "../pulses/index.ts";
export type { RunView } from "../pulses/index.ts";
export { countOf, focusOf, hasScenarioViews, lineDiff, rungOf, type Mark, type MarkedItem, type MarkedPage, type Rung } from "../pulses/index.ts";
export type { ExportResult, StartOverQuestion, WorkRequest, WorkResult, WorkRunOptions } from "../pulses/index.ts";

// The types the session's data reaches, each nameable by a front end.
export type { ChatRole, NoticeInput } from "../sentinel/index.ts";
export type { ChatRecord } from "../chat/index.ts";
export type { ConfigLine, ConfigLineKind, PulseMode } from "../project/index.ts";
export type { ModelRole, SettingKey, SettingValues } from "../project/index.ts";
export type { JobRef, TranscriptRecord } from "../chat/index.ts";
export type { JobStatus } from "../pulses/index.ts";
export type { AgentTally, BuildingSpec, SpecConflict, UsageReport } from "../ledger/index.ts";
export type { JobCases, ScenarioCases, ScenarioRef, TouchedSpec } from "../plan/index.ts";
export type { LaunchCause } from "../launch/index.ts";
export type { ExportedCode, LaunchedProcess } from "../launch/index.ts";
export type { ItemState, MapItem, MapPage, MapScenarios } from "../pulses/index.ts";
export type { MapCodebase, MapPulse, ModuleCompletion, Track } from "../pulses/index.ts";
export type { AgentRef, LedgerEntry, LedgerEvent } from "../ledger/index.ts";
export type { LedgerEntryOf, PulseView } from "../pulses/index.ts";
export type { DiffWhere } from "../plain/index.ts";
export type { ScriptKind } from "../agent/index.ts";
export type { SandboxSummary, Wall } from "../sandbox/index.ts";
