export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** A model, and how hard it thinks - either may be left to the one it inherits from. */
export interface ModelChoice {
  /** "provider/model-id". */
  model?: string;
  thinking?: ThinkingLevel;
}

/**
 * The agents turri starts, by what they do - each can be given its own model, thinking and turn limit (`models:`).
 * The conformance agent writes the conformance tests and fixes the code they find wrong; the unit-test and conformance
 * arbiters are both `arbiter`. No agent judges a conformance run any more: a `models: judge` entry, as an `explorer`
 * one, is an earlier turri's and is ignored - as are the capture tiers (`capture`, `capture-analysis`,
 * `capture-exploration`): capture's sub-agents are coding agents.
 */
export const AGENT_ROLES = [
  "chat",
  "sentinel",
  "planner",
  "diagnosis",
  "launch",
  "coding",
  "conformance",
  "reviewer",
  "test-reviewer",
  "arbiter",
  "debugger",
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

/** `sentinel:` - on, off, or `ask`: on once the person says so, asked before it first opens in a session. */
export type SentinelSetting = boolean | "ask";

/** How work is cut into pulses: `auto` (planner groups up to max-specs-per-pulse) or `module` (one whole pulse per module). */
export type PulseMode = "auto" | "module";

/** A role's model and thinking, and how long each of its turns may take, in seconds - each may be left out. */
export interface RoleChoice extends ModelChoice {
  turnLimit?: number;
}

export interface ProjectConfig {
  /** The .plain file the module command builds when it is given none. */
  module?: string;
  /** The model `turri` starts with: the one the person talks to. */
  harnessModel?: ModelChoice;
  /** The model the regeneration agents run on - every regeneration, conformance, repair and memento change. Unset: the harness model. */
  codingModel?: ModelChoice;
  /**
   * The model of the agents that look over the work rather than do it: the reviews - of the code and of the conformance
   * tests - and the debugger, when `models:` names none for it. No agent is called the judge any more. Unset: the coding model.
   */
  judgeModel?: ModelChoice;
  /**
   * Whether the code and its unit tests - and the conformance tests - are reviewed once they pass: two reviews at
   * most, the second weighed by the arbiter. false: the work goes on once its tests pass. Unset: false.
   */
  review?: boolean;
  /** Experimental features, off unless explicitly enabled. */
  experimental?: { minimalHarness?: boolean; minimalChat?: boolean };
  /**
   * Whether the coding agent and the reviewer have can_it_fail: a bug put in the code for one run of the unit tests,
   * to see that a test catches it - on a copy, or in place and put back after. Unset: true.
   */
  mutationTesting?: boolean;
  /**
   * Whether turri stops a running job the memento has moved on from - a memento change, or a file it links edited - and
   * regenerates the memento as it now is instead. false: the job runs to its end and lands what it was regenerating, and
   * what changed since is regenerated on top of it by the next job: something lands as soon as it can, the software
   * evolving job by job. The person's own halt stops a job either way. Unset: true.
   */
  allowToStopJobs?: boolean;
  /**
   * Whether every pulse that lands code is launched (docs/launch.md): in the background, on the launch track - the newest
   * commit winning, no pulse waiting on it - by an agent that follows the project's launch guidance. Unset: false.
   */
  launchAfterPulse?: boolean;
  /**
   * Whether the session has a sentinel: a chat of its own that every finished pulse goes to - checked, what is launched tested,
   * and what is wrong put to the person - instead of the chat that asked for it (docs/sentinel.md). `ask`: the person is
   * asked, before it first opens in a session, whether to start it. Unset: ask.
   */
  sentinel?: SentinelSetting;
  /**
   * The folder of the test plain files, from the project's folder: a functional spec's scenarios are in its test plain
   * file in `<test-dir>/<module>/`. Unset: `tests`.
   */
  testDir?: string;
  /**
   * Whether functional specs' scenarios are written and conformance tested (conformance-switch.ts). False: none - no
   * conformance pulse, no conformance testing script, the chat's conform refused; the test plain
   * files there are kept, and not tested. They make each change take about twice as long, so only the person turns them
   * on - /conform, or this key. Unset: false.
   */
  conformanceTests?: boolean;
  /**
   * Whether `/capture` writes test reqs, testing scenarios and a conformance testing script, turning `conformance-tests: true`
   * on in the captured project. False (`capture-conformance: false`, or `turri --skip-capture-conformance`): skips all three
   * and leaves conformance tests off. Unset: true.
   */
  captureConformance?: boolean;
  /**
   * A folder, from the project's folder, that a codebase with no base module starts from - a copy of it, once,
   * before its first pulse: code to build on, files to use (src/regenerate/base-folder.ts). Unset: it starts empty.
   */
  baseFolder?: string;
  /**
   * A folder, from the project's folder, that every base chain of the project is built in - one codebase, whichever
   * module is asked for, its code built on what is there already: an application to work on, the project's folder inside
   * it (`build-into: ..`). The records, notes and history are turri's, kept in `.turri/build-into/` (src/regenerate/place.ts).
   * The project's alone. Unset: each module is built in `plain_modules/<module>/code`, on a copy of its base module's code.
   */
  buildInto?: string;
  /**
   * The codebase the project's ***plain is captured from, by path from the project's folder (`..` for a project in `plain/`
   * inside it): where `/capture` with no path captures from, and what `base-folder:` is ignored for when `build-into:`
   * names the same folder - the code is regenerated there, on the files the base folder was copied from. Written by
   * `openProject` and by capture. The project's alone. Unset: the project is captured from no codebase.
   */
  captureFrom?: string;
  /** Path from the root to the unit testing script. */
  unittestsScript?: string;
  /** Path from the root to the conformance testing script. */
  conformanceTestsScript?: string;
  /** Run on the build before every conformance testing script run: `<script> <build folder>`. */
  prepareEnvironmentScript?: string;
  /**
   * What the testing scripts run on, on this machine: the code in place (the default) - as for an integration whose
   * scripts merge it into a host codebase - or a fresh copy of the code.
   */
  testingScriptsRunOn?: "copy" | "in-place";
  /** How many jobs run at once in the chat - modules that share nothing build side by side up to it. Unset: from the machine's memory. */
  parallelJobs?: number;
  /**
   * The ***plain authoring rules (genome/rules/<name>.md) left out of the conversation's prompt and every memento-writing
   * agent's, by name: a rule a project's own skills or AGENTS.md replace. The project's alone.
   */
  rulesOff?: string[];
  /**
   * Tokens of conversation - what an agent has done, past its instructions - after which an agent that keeps its
   * session through a job is compacted between turns. The project's alone. Unset: 100k.
   */
  compactAt?: number;
  /** The most functional specs the planner puts in one pulse. Unset: 3. A module's own file wins. */
  /** How work is cut into pulses: `auto` (default) or `module` (one whole pulse per module, skipping the planner). */
  pulseMode?: PulseMode;
  maxSpecsPerPulse?: number;
  /** The most lines of memento - its functional specs and the definitions they bring - in one pulse; past it, split. Unset: 120. */
  maxLinesPerPulse?: number;
  /**
   * What passes through to the agents' commands beside the scrubbed environment: every variable of the dotenv `files`
   * (paths from the project root), and the `vars` named, from the environment turri was started in. A module's own are
   * added to the project's.
   */
  agentEnv?: { files: string[]; vars: string[] };
  /**
   * Folders of this machine an agent's commands may read beside the system's and the toolchains turri finds itself: a
   * toolchain installed somewhere unusual. A module's own are added to the project's.
   */
  toolchains?: string[];
  /**
   * Megabytes of the ledger - what turri did, as facts, in .turri/ledger - the project keeps: past it, the oldest runs'
   * are pruned when a run first writes. 0 keeps none, and writes none. The project's alone. Unset: 100.
   */
  ledgerKeep?: number;
  /**
   * Whether turri keeps what it writes for a person debugging it: every agent's whole log and saved session, each
   * pulse's log, the testing scripts' and services' outputs, the agents' temporary files, and the dependencies installed
   * in the modules a chain has left behind. Off, only what turri reads to work is kept. The project's alone. Unset: false.
   */
  debug?: boolean;
  /**
   * Megabytes of package caches - plain_modules/.turri/cache, and the caches in the agents' home folders - the project
   * keeps: past it, the least recently written are removed when a run first starts an agent's command. 0 keeps none.
   * The project's alone. Unset: 4096.
   */
  cacheKeep?: number;
  /** Each agent role's own model, thinking and turn limit; `default` for every role not named. */
  models?: Partial<Record<AgentRole | "default", RoleChoice>>;
  /** Seconds each turn of an agent a pulse starts has, for every role without its own. Unset: 120. 0: none. */
  turnLimit?: number;
  /**
   * Seconds a command may run before it is stopped - an agent's own, and each run of a testing script, which counts as
   * failed when stopped. `TURRI_COMMAND_TIMEOUT` in turri's environment wins over it. Unset: 120.
   */
  commandTimeout?: number;
}

/** The config keys, as written in the file. */
export const CONFIG_KEYS = {
  module: "module",
  harnessModel: "harness-model",
  codingModel: "coding-model",
  judgeModel: "judge-model",
  review: "review",
  experimental: "experimental",
  mutationTesting: "mutation-testing",
  allowToStopJobs: "allow-to-stop-jobs",
  launchAfterPulse: "launch-after-pulse",
  sentinel: "sentinel",
  testDir: "test-dir",
  conformanceTests: "conformance-tests",
  captureConformance: "capture-conformance",
  baseFolder: "base-folder",
  buildInto: "build-into",
  captureFrom: "capture-from",
  unittestsScript: "unittests-script",
  conformanceTestsScript: "conformance-tests-script",
  prepareEnvironmentScript: "prepare-environment-script",
  testingScriptsRunOn: "testing-scripts-run-on",
  parallelJobs: "parallel-jobs",
  rulesOff: "rules-off",
  compactAt: "compact-at",
  pulseMode: "pulse-mode",
  maxSpecsPerPulse: "max-specs-per-pulse",
  maxLinesPerPulse: "max-lines-per-pulse",
  agentEnv: "agent-env",
  toolchains: "toolchains",
  ledgerKeep: "ledger-keep",
  debug: "debug",
  cacheKeep: "cache-keep",
  models: "models",
  turnLimit: "turn-limit",
  commandTimeout: "command-timeout",
} as const satisfies Record<keyof ProjectConfig, string>;

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
