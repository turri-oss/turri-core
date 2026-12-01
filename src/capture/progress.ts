import { sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { AgentWatch } from "./agents.ts";

/**
 * A capture as it runs, for whoever shows it - the chat's lines above the input. A capture works in the background
 * for minutes; without these, nothing on the screen moves between its start and its report, a capture at work cannot
 * be told from one that hangs, and nobody can tell how much is left.
 *
 *   capture shorty  ✓ survey ━ ✓ outline ━ ⠋ features ─ ○ concepts ─ ○ readability ─ ○ interface ─ ○ trial ─ ○ scripts  phase 3 of 8
 *     ██████▓▓▓▓▓▓░░░░░░░░░░░░  1 of 3 features captured, 2 at work · 2m 10s · $0.84
 *       feature short-links#create-link   40s  ○ read app/api/links.py · thinking
 *       feature short-links#follow-link    5s  waiting for the model
 *     captured short-links#link-clicks: 1 functional spec
 *
 * The first line: its phases, as a skill's are drawn - those done ticked, the one it is in spinning, those to come - and
 * how far through them it is. Under it, the phase it is in: a strip of its work in the regen panel's colours - done,
 * at work, waiting - what that is in words, how long it has taken and what its models have cost. Under that, each agent
 * at work: what it does, for how long, and what it did last. Last, what the capture said last.
 */

/** Where a graph capture is: its steps (graph/flow.ts), each a stage. */
export const CAPTURE_STAGES = ["sort", "cards", "edges", "overview", "interface", "checkpoint-a", "features", "shape", "checkpoint-b", "modules", "tests", "writers", "editor", "coverage", "per-module", "files"] as const;
export type CaptureStage = (typeof CAPTURE_STAGES)[number];

export interface CaptureAgentStatus {
  /** What it does: `card src/calc.py`, `writer add`. */
  label: string;
  /** When it started. */
  since: number;
  /** The last thing it did: `○ read app/main.py`. */
  did?: string;
  /** What it is at this moment: thinking, waiting for the model, writing a call. */
  now?: string;
}

/** A capture's phases, as its first line names them: the steps grouped (`phaseOf`). */
export const CAPTURE_PHASES = ["sort", "cards", "overview", "features", "writers", "per module", "files"];

/** The phases to show and the zero-based position the capture is at. */
export function capturePhases(status: Pick<CaptureStatus, "stage">): { phases: readonly string[]; current: number } {
  return { phases: CAPTURE_PHASES, current: phaseOf(status.stage) };
}

/** A model's account is one short line of prose in the transcript, even if its reply ran long. */
export function findingLine(text: string): string {
  const line = stripVTControlCharacters(text).replace(/\s+/g, " ").trim();
  return line.length <= 280 ? line : `${line.slice(0, 279).trimEnd()}…`;
}

/** The phase a stage is part of, by its place in CAPTURE_PHASES. */
export function phaseOf(stage: CaptureStage): number {
  switch (stage) {
    case "sort":
      return 0;
    case "cards":
    case "edges":
      return 1;
    case "overview":
    case "interface":
    case "checkpoint-a":
      return 2;
    case "features":
    case "shape":
    case "checkpoint-b":
    case "modules":
    case "tests":
      return 3;
    case "writers":
    case "editor":
    case "coverage":
      return 4;
    case "per-module":
      return 5;
    case "files":
      return 6;
  }
}

export interface CaptureStatus {
  root: string;
  started: number;
  stage: CaptureStage;
  pipeline?: "graph";
  /** Features formed from the graph so far, and how many of them are written - or failed. */
  features: { formed: number; written: number };
  /** The work of a stage other than the writers - cards, tests, modules, scripts - given as it starts, and how much is done. */
  work: { done: number; total: number };
  /** The agents at work, in the order they started. */
  agents: CaptureAgentStatus[];
  /** What its models have cost so far, in dollars. */
  cost: number;
  /** What it said last: an area split, a feature captured. */
  last?: string;
}

/** Keeps a capture's status as it runs, and hands on every line it says and every change. */
export class CaptureTracker {
  readonly status: CaptureStatus;
  private readonly progress: (line: string) => void;
  private readonly watch: (status: CaptureStatus) => void;

  constructor(root: string, progress: (line: string) => void = () => {}, watch: (status: CaptureStatus) => void = () => {}) {
    this.status = { root, started: Date.now(), stage: "sort", pipeline: "graph", features: { formed: 0, written: 0 }, work: { done: 0, total: 0 }, agents: [], cost: 0 };
    this.progress = progress;
    this.watch = watch;
    this.changed();
  }

  /** The stage it is at, with how much work it has to do there, when it is counted. */
  stage(stage: CaptureStage, total = 0): void {
    this.status.stage = stage;
    this.status.work = { done: 0, total };
    this.changed();
  }

  /** A piece of the stage's work done. */
  worked(): void {
    this.status.work.done += 1;
    this.changed();
  }

  said(line: string): void {
    this.status.last = line;
    this.progress(line);
    this.changed();
  }

  /** The features formed from the graph, and how many are written. */
  counted(features: { formed: number; written: number }): void {
    this.status.features = features;
    this.changed();
  }

  /** An agent's watch: it shows while the agent works, with what it did last. */
  agent(label: string, assignment: string): AgentWatch {
    const root = this.status.root;
    let shown: CaptureAgentStatus | undefined;
    let dollars = 0;
    let planShown = false;
    const plan = (line?: string) => {
      if (shown === undefined || planShown) return;
      planShown = true;
      this.said(`${label} · plan: ${findingLine(line ?? "") || assignment}`);
    };
    return {
      started: () => {
        shown = { label, since: Date.now() };
        this.status.agents.push(shown);
        this.changed();
      },
      plan,
      did: (line) => {
        if (shown === undefined) return;
        plan();
        shown.did = activityLine(line, root);
        this.changed();
      },
      now: (label) => {
        if (shown === undefined || shown.now === label) return;
        if (label === undefined) delete shown.now;
        else shown.now = label;
        this.changed();
      },
      spent: (cost) => {
        dollars += cost;
        this.status.cost += cost;
        this.changed();
      },
      finding: (text) => {
        plan();
        const line = findingLine(text);
        if (line) this.said(`${label}: ${line}`);
      },
      ended: () => {
        plan();
        const since = shown?.since;
        this.status.agents = this.status.agents.filter((agent) => agent !== shown);
        shown = undefined;
        if (since !== undefined) this.said(`${label} · ${duration(Date.now() - since)} · $${dollars.toFixed(2)}`);
      },
    };
  }

  private changed(): void {
    this.watch(this.status);
  }
}

/** A tool call as the activity says it, for a line of its own: no role, no model's time, the codebase's paths relative to it. */
export function activityLine(line: string, root: string): string {
  const trimmed = line
    .trim()
    .replace(/^\([\w-]+\)\s+/, "")
    .replace(/\s+\(model [^)]*\)$/, "");
  const slashedRoot = root.split(sep).join("/");
  return [`${root}${sep}`, `${slashedRoot}/`].reduce((text, prefix) => text.split(prefix).join(""), trimmed);
}

/** The stages whose work is counted as they start - cards, tests, modules, scripts - rather than from the features. */
const COUNTED_STAGES = new Set<CaptureStage>(["cards", "tests", "per-module", "files"]);

/** The phase's work, for its strip: how much there is, how much is done, how much is at work - none while it is not counted. */
export function workOf(status: CaptureStatus): { total: number; done: number; running: number } | undefined {
  if (status.stage === "writers" || status.stage === "coverage") {
    const { formed, written } = status.features;
    if (formed === 0) return undefined;
    const running = status.agents.filter((agent) => /^(gap )?writer /.test(agent.label)).length;
    return { total: formed, done: written, running: Math.min(running, formed - written) };
  }
  if (!COUNTED_STAGES.has(status.stage)) return undefined;
  const { total, done } = status.work;
  if (total === 0) return undefined;
  return { total, done, running: Math.min(status.agents.length, total - done) };
}

/** Where the capture is, in words - with its work counted where the phase has it. */
export function captureStageText(status: CaptureStatus, work: { total: number; done: number; running: number } | undefined): string {
  const atWork = work !== undefined && work.running > 0 ? `, ${work.running} at work` : "";
  const counted = (what: string, total: number) => (total === 1 ? what : `${what}s`);
  switch (status.stage) {
    case "sort":
      return "sorting the files: captured, carried, evidence or left out";
    case "cards":
      return work !== undefined ? `${work.done} of ${work.total} ${counted("card", work.total)} written${atWork}` : "writing a card for each chunk of the code";
    case "edges":
      return "linking the cards: what each chunk needs of the others";
    case "overview":
      return "settling the parts, the stack, the rules and the glossary";
    case "interface":
      return "taking the interface from the code";
    case "checkpoint-a":
    case "checkpoint-b":
      return "the steward is looking at what looks off";
    case "features":
      return "forming the features from the interface, along the graph";
    case "shape":
      return "shaping the graph: one feature for each capability, nothing said twice";
    case "modules":
      return "gathering the features into modules by concern";
    case "tests":
      return work !== undefined ? `linking the original's tests and docs: ${work.done} of ${work.total} done${atWork}` : "linking the original's tests and docs";
    case "writers": {
      const { formed, written } = status.features;
      return `${written} of ${formed} ${counted("feature", formed)} written${atWork}`;
    }
    case "editor":
      return "the editor is reading each part's ***plain whole, and handing it back as it reads best";
    case "coverage":
      return "asking the graph what no feature captured";
    case "per-module":
      return work !== undefined ? `${work.done} of ${work.total} ${counted("module", work.total)} read, checked against the code and tried on the original${atWork}` : "reading each module, checking it against the code and trying its scenarios";
    case "files":
      return work !== undefined ? `writing the ***plain and the testing scripts: ${work.done} of ${work.total} done${atWork}` : "writing the ***plain and the testing scripts";
  }
}

/** `40s`, `2m 10s`, `1h 05m`. */
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
