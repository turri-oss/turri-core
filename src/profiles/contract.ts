import type { createExecutor, TurnOptions } from "../agent/index.ts";

type ExecutorOptions = Parameters<typeof createExecutor>[0];
export type Tool = ExecutorOptions["customTools"][number];
export interface Equipment {
  tools(input: {
    checks: Tool[];
    conflict?: Tool;
    gap: Tool;
    submit: Tool;
    notes: Tool;
    copy: () => Tool;
    workspace: () => string;
    checkEnvironment: ExecutorOptions["checkEnvironment"];
  }): Pick<ExecutorOptions, "tools" | "customTools" | "system" | "checkEnvironment">;
  dispose?(): Promise<void>;
}
interface Task {
  module: string;
  memento: string;
  base: boolean;
  buildInto: boolean;
  byCase: boolean;
  cases: string;
}
export interface AgentProfile {
  agentTesting?: boolean;
  mementoSearch?: boolean;
  name: "standard" | "minimal";
  equip(space: { cwd: string; buildDir: string; write: string[]; resourceFolder: string; coding: boolean }): Equipment;
  coding(
    task: Task & {
      empty: boolean;
      fromBase: boolean;
      inPlace: boolean;
      implemented: boolean;
      future: boolean;
      scenarios: boolean;
      codebaseMap: boolean;
      writesTests: boolean;
    },
  ): string;
  conformance(
    task: Task & { codeDir: string; forChange: boolean; functionality: string; fileLabel: string; conformanceLabel: string; acceptanceLabel: string },
  ): string;
  /** Standard agents get orientation, scripts, self-check guidance and a notes handover. */
  instructions(task: string, enrich: () => string): string;
  handover?: TurnOptions;
  mutationCheck: boolean;
  workingNotes: boolean;
  readOutput: boolean;
  draft(): string;
  loopWarning(stop: boolean): string;
  timeout(info: { what: string; command: string; limit: string; output: string }): string;
  failure(info: { what: string; command: string; exitCode: string; staticOnly: boolean; output: string; missing: boolean; needs: string }): string;
}
