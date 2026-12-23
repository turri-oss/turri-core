// :SystemLibrary: Direct exports by file under src/system. index.ts re-exports
// all entries except those marked direct only.

// src/system/environment.ts
// SDK: MIN_NODE, nodeVersionOk, coreVersion
// :NodeSupport: func-id: node-support
/** The oldest Node that runs .ts files by itself, which is how turri runs. */
export declare const MIN_NODE: readonly [22, 19];
// :NodeSupport: func-id: node-support
export declare function nodeVersionOk(version?: string): boolean;
// :CoreIdentity: func-id: core-identity
export declare const PACKAGE_ROOT: string;
// :CoreIdentity: direct only; func-id: core-identity
export declare const AGENT_DIR: string;
// :CoreIdentity: direct only; func-id: core-identity
export declare function piVersion(): string | undefined;
// :CoreIdentity: func-id: core-identity
export declare function coreIdentity(): { version: string | null; git_commit: string | null; git_dirty: boolean | null };
// :CoreIdentity: func-id: core-identity
/** The core's own version - and its commit, when it runs from a clone - with the pi it runs on. */
export declare function coreVersion(): { version: string | null; commit: string | null; changed: boolean | null; pi: string | null };
// :Commands: direct only; func-id: run-command
export declare function runs(command: string, args?: string[]): boolean;

// src/system/checks.ts
// SDK: Level, Check, checkNode, verdictOf, describeChecks
export type Level = 'ok' | 'missing' | 'limited' | 'info';
export interface Check {
    level: Level;
    name: string;
    detail: string;
    /** More about it, a line each, shown under the detail. */
    more?: string[];
    /** What to run or do about it. */
    fix?: string;
}
// :Checks: direct only; func-id: report-checks
export declare const MARK: Record<Level, string>;
// :NodeSupport: func-id: node-support
/** The first doctor result, available even before the CLI loads pi or asks about providers. */
export declare function checkNode(): Check;
// :Checks: func-id: report-checks
/** What the checks add up to: whether turri can run here, and a line saying so - with its marks, uncoloured. */
export declare function verdictOf(checks: Check[]): { ready: boolean; limited: boolean; text: string };
// :Checks: func-id: report-checks
/** The checks as plain text, a line each and what to do under it, and the verdict - for a reader that is not a terminal. */
export declare function describeChecks(checks: Check[]): string;

// src/system/atomic-write.ts
// :FilePublication: func-id: publish-file
export declare function writeAtomically(file: string, text: string): void;

// src/system/machine-paths.ts
// :Paths: func-id: inspect-paths
export declare function canonicalPath(path: string): string;
// :Paths: func-id: inspect-paths
export declare function isFileAt(path: string): boolean;
// :Paths: func-id: inspect-paths
export declare function isFolder(path: string): boolean;
// :MachineRoots: func-id: machine-roots
export declare const MACOS_MACHINE: string[];
// :MachineRoots: func-id: machine-roots
export declare const LINUX_MACHINE: string[];
// :MachineRoots: func-id: machine-roots
export declare function machineReadable(platform?: NodeJS.Platform): string[];

// src/system/concurrency.ts
// :Capacity: func-id: share-capacity
export declare class ConcurrencyGate {
  constructor(limit?: number);
  get active(): number;
  get limit(): number;
  get full(): boolean;
  resize(limit?: number): void;
  acquire(signal?: AbortSignal): Promise<() => void>;
}

// src/system/process.ts
// :Commands: direct only; func-id: run-command
export interface AsyncRun { status: number | null; stdout: string; stderr: string; error?: Error }
// Synchronous launch exception: ReferenceError: Cannot access 'timer' before initialization
// :Commands: func-id: run-command
export declare function spawnAsync(command: string, args: string[], options?: { env?: NodeJS.ProcessEnv; timeout?: number; cwd?: string }): Promise<AsyncRun>;
// :Commands: func-id: run-command
export declare const yieldToHost: () => Promise<void>;
// :Commands: func-id: missing-command
export declare function missingToolchain(run: { exitCode: number; output: string }): { command?: string } | undefined;
// :Commands: func-id: find-command
export declare function onThisMachine(command: string, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string | undefined;

// src/system/toolchains.ts
export interface StackNeed { toolchain: string; commands: string[]; words: string[]; version?: string }
// :StackNeeds: direct only; func-id: compare-needs
export type OlderNeed = StackNeed & { version: string; found: string };
export type MachineNeeds = Array<{ module: string; needs: StackNeed[]; missing: StackNeed[]; older: OlderNeed[] }>;
// :StackNeeds: direct only; func-id: compare-needs
export declare function olderThan(a: string, b: string): boolean;
// :StackNeeds: func-id: infer-stack
export declare function stackOf(text: string): StackNeed[];
// :StackNeeds: func-id: compare-needs
export declare function needsAgainst(modules: Array<{ module: string; reqs: string[] }>, here: (command: string) => boolean, versions: Map<string, string | undefined>): MachineNeeds;
// :Commands: func-id: find-command
export declare const onMachinePath: (command: string) => boolean;
// :Languages: func-id: available-languages
export declare const STDLIB_LANGUAGES: Array<{ language: string; commands: string[] }>;
// :Languages: func-id: available-languages
export declare function jdkHereAsync(): Promise<boolean>;
// :Languages: func-id: available-languages
export declare function jdkHere(): boolean;
// :Languages: func-id: available-languages
export declare function toolchainCheck(has: (command: string) => boolean, jdk?: () => boolean): (command: string) => boolean;
// :Languages: func-id: available-languages
export declare function languagesOnMachine(has?: (command: string) => boolean): { ready: typeof STDLIB_LANGUAGES; missing: typeof STDLIB_LANGUAGES };
// :VersionProbe: direct only; func-id: probe-versions
export declare function versionIn(toolchain: string, output: string): string | undefined;
// :VersionProbe: func-id: probe-versions
export declare function versionHere(toolchain: string): string | undefined;
// :VersionProbe: func-id: probe-versions
export declare function versionHereAsync(toolchain: string): Promise<string | undefined>;
// :VersionProbe: func-id: probe-versions
export declare function probeCommandVersion(command: string): string | undefined;
// :ScriptInspection: func-id: inspect-script
export declare function scriptAgainstMachine(text: string, machine?: { has?: (command: string) => boolean; exists?: (path: string) => boolean }): string[];
// :ScriptInspection: func-id: inspect-script
export declare function readScript(path: string): string | undefined;
