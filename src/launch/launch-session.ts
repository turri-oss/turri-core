import { dirname, join } from "node:path";
import { holdsAcross } from "../codebase/index.ts";
import { configForPlainFile, distDirFor, projectDirOf, readProjectConfig } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import type { PulseSpec } from "../ledger/index.ts";
import { pulseName, type Job, type JobRegistry } from "../pulses/index.ts";
import { runLaunchAgent } from "./launch-agent.ts";
import { createLaunchTrack, launchText, type Launch, type LaunchTrack } from "./launch-track.ts";
import { runningLaunched, type LaunchedProcess } from "./launch.ts";

/** A manual module check waiting on a launch. */
export interface LaunchCheckTarget {
  id: string;
  module: string;
}

/**
 * What the sentinel waits on of the launch track: a pulse is tested only in a launch whose commit holds the pulse's, and
 * a check only in what runs of its module - each told once its codebase's launches are settled.
 */
export interface SentinelLaunches {
  /** Resolves once what runs can be tested for the pulse, or there is nothing running to test it in. Throws when what runs cannot hold it - turri got it wrong. */
  readyFor(job: Job): Promise<void>;
  /** Resolves once what runs of the check's module is settled. Throws when nothing of it runs. */
  readyForCheck(check: LaunchCheckTarget): Promise<void>;
  /** Resolves once nothing of the codebase's is launching or waiting to - nor of a module built on it that took its launches over. */
  settled(codebase: string): Promise<void>;
  /** The codebases whose launches a launch replaces - what they started stopped: its own, and the modules below it. Default: its own. */
  replacing?(launch: Launch): string[];
  /**
   * How the person tries what the sentinel tested a pulse or a check in, as its launch said it - where it runs, or the
   * commands to run it from `dist/<module>`. Nothing when that did not come up, or said nothing.
   */
  tryIt?(work: { job: Job } | { check: LaunchCheckTarget }): string | undefined;
}

/**
 * A session's launches (docs/launch.md): its launch track, what each pulse that landed ended on, and what the sentinel
 * waits on of them - a pulse is tested only in a launch whose commit holds the pulse's.
 */

/** What a pulse that landed ended on, and whether its launch was asked for. */
interface Landed {
  commit: string;
  plainFile: string;
  codebase: string;
  /** The launch asked for it, under launch-after-pulse - or why it could not be. */
  launch?: string;
  notAsked?: string;
}

/** What runs for a pulse, as the sentinel is told it. */
export interface PulseLaunch {
  /** The commit the pulse landed - none when it did not land. */
  commit?: string;
  /** launch-after-pulse was off as it landed: nothing launched for it. */
  off?: boolean;
  /** Its launch could not be asked for, and why. */
  notAsked?: string;
  /** The launch whose commit holds it - what runs. */
  launch?: Launch;
  /** The person stopped the launch: nothing runs to test. */
  stopped?: boolean;
  /** The pulses that landed after it which the launch holds too, oldest first. */
  later: Job[];
  /** Its functional specs a later pulse in the launch changed too: those pulses' checks test them. */
  laterSpecs: PulseSpec[];
  running: LaunchedProcess[];
}

export interface SessionLaunches extends SentinelLaunches {
  track: LaunchTrack;
  /** A pulse landed, its commit final: kept - and, under launch-after-pulse, its launch asked for. */
  landed(input: { job: Job; plainFile: string; moduleName: string; commit: string; title: string }): void;
  /** What runs for a pulse, once `readyFor` resolved. */
  forPulse(job: Job): PulseLaunch;
  /** What the sentinel is told to carry on with a paused check: throws when what runs no longer holds it. */
  resumeText(work: { job: Job } | { check: LaunchCheckTarget }): string;
}

/** How long a pulse that landed is waited for to say its commit: the loop says it as the pulse settles. */
const COMMIT_WAIT_MS = 10_000;

interface SessionLaunchOptions {
  cwd: string;
  jobs: JobRegistry;
  /** The launch agent's model: the coding model of the codebase. */
  model: (plainFile: string) => string | undefined;
  onChange: (launch: Launch) => void;
  /** A launch's agent said more, as it streams. */
  onOutput?: (launch: Launch, text: string) => void;
}

function startLaunchTrack(options: SessionLaunchOptions): LaunchTrack {
  const track = createLaunchTrack({
    cwd: options.cwd,
    run: (launch, code, signal, freed) => {
      const model = options.model(launch.plainFile);
      const onOutput = options.onOutput;
      return runLaunchAgent({
        launch,
        code,
        cwd: options.cwd,
        signal,
        freed,
        ...(model !== undefined ? { model } : {}),
        ...(onOutput !== undefined ? { onDelta: (text: string) => onOutput(launch, text) } : {}),
      });
    },
    onChange: options.onChange,
  });
  // What an earlier session's launches left running holds the ports this one's need: stopped as the session starts.
  void track.sweep().catch(() => undefined);
  return track;
}

export function createSessionLaunches(options: SessionLaunchOptions): SessionLaunches {
  const landedPulses = new Map<string, Landed>();
  const waiters = new Map<string, Array<() => void>>();
  const track = startLaunchTrack(options);

  /** Whether the pulse's module launches what lands: its config as the pulse was queued with it. */
  const launchesAfter = (job: Job) => {
    try {
      return readProjectConfig(options.cwd, job.configModule).launchAfterPulse === true;
    } catch {
      return false;
    }
  };
  const landedJob = (job: Job) => job.status === "succeeded" && job.details?.landed === true && job.module !== undefined;

  /** The pulse's landing, once the loop has said its commit - none for one that did not land, or never said. */
  const landingOf = async (job: Job): Promise<Landed | undefined> => {
    if (!landedJob(job)) return undefined;
    const known = landedPulses.get(job.id);
    if (known !== undefined) return known;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, COMMIT_WAIT_MS);
      const list = waiters.get(job.id) ?? [];
      list.push(() => (clearTimeout(timer), resolve()));
      waiters.set(job.id, list);
    });
    return landedPulses.get(job.id);
  };

  return {
    track,
    landed({ job, plainFile, moduleName, commit, title }) {
      const landing: Landed = { commit, plainFile, codebase: moduleName };
      if (configForPlainFile(plainFile).launchAfterPulse === true) {
        try {
          const { launch } = track.request({ plainFile, commit, cause: { pulse: job.id, title } });
          landing.codebase = launch.codebase;
          landing.launch = launch.id;
        } catch (error) {
          landing.notAsked = error instanceof Error ? error.message : String(error);
        }
      }
      landedPulses.set(job.id, landing);
      for (const resolve of waiters.get(job.id) ?? []) resolve();
      waiters.delete(job.id);
    },
    async readyFor(job) {
      // Nothing is launched for it: there is nothing to wait for.
      if (!launchesAfter(job)) return;
      const landing = await landingOf(job);
      if (landing === undefined || landing.launch === undefined) return;
      await track.settled(landing.codebase);
      if (lastFor(track, landing.codebase)?.status === "stopped") return;
      mustHold(track, job, landing);
    },
    async readyForCheck(check) {
      await track.settled(check.module);
      if (track.runs(check.module) === undefined && runningLaunched(check.module).length === 0) {
        throw new Error(`nothing of ${check.module} is launched to test it in - ask the chat to try it first, which launches it.`);
      }
    },
    settled: (codebase) => track.settled(codebase),
    replacing: (launch) => track.replacing(launch),
    forPulse(job) {
      const landing = landedPulses.get(job.id);
      if (landing === undefined) return { later: [], laterSpecs: [], running: [], ...(landedJob(job) && !launchesAfter(job) ? { off: true } : {}) };
      const launch = track.runs(landing.codebase);
      const base = {
        commit: landing.commit,
        running: runningLaunched(launch?.codebase ?? landing.codebase),
        later: [] as Job[],
        laterSpecs: [] as PulseSpec[],
      };
      if (landing.notAsked !== undefined) return { ...base, notAsked: landing.notAsked };
      if (landing.launch === undefined) return { ...base, off: true };
      if (launch === undefined || !track.holds(landing.codebase, landing.commit)) return { ...base, stopped: true };
      return { ...base, launch, ...laterChanges(job, landing, launch, options.jobs, landedPulses) };
    },
    tryIt(work) {
      let launch: Launch | undefined;
      if ("job" in work) {
        const landing = landedPulses.get(work.job.id);
        if (landing === undefined || landing.launch === undefined) return undefined;
        launch = track.runs(landing.codebase);
        if (launch === undefined || !track.holds(landing.codebase, landing.commit)) return undefined;
      } else launch = track.runs(work.check.module);
      const said = launch?.summary?.trim();
      return launch?.status === "launched" && said !== undefined && said !== "" ? said : undefined;
    },
    resumeText(work) {
      return "job" in work ? resumedPulse(track, work.job, landedPulses.get(work.job.id)) : resumedCheck(track, work.check);
    },
  };
}

const short = (commit: string) => commit.slice(0, 7);

/** The last launch that took the codebase's code on - its own, or one of a module built on it - none superseded. */
function lastFor(track: LaunchTrack, codebase: string): Launch | undefined {
  return [...track.list()].reverse().find((launch) => launch.status !== "superseded" && track.replacing(launch).includes(codebase));
}

/** Throws when what runs of the codebase's code does not hold the pulse's commit. */
function mustHold(track: LaunchTrack, job: Job, landing: Landed): Launch {
  const runs = track.runs(landing.codebase);
  if (runs === undefined) {
    const last = lastFor(track, landing.codebase);
    const by = last?.replacedBy !== undefined ? track.list().find((launch) => launch.id === last.replacedBy) : undefined;
    if (last !== undefined && by !== undefined && by.codebase !== last.codebase) {
      throw new Error(
        `what ${last.codebase}'s launch ${last.id} started was stopped for ${by.codebase}'s launch ${by.id}, which needed what it held - nothing of ${landing.codebase} runs to test pulse ${job.id} in.`,
      );
    }
    throw new Error(`nothing of ${landing.codebase} runs - no launch holds pulse ${job.id}'s commit ${short(landing.commit)}, and none that would is waiting.`);
  }
  if (!track.holds(landing.codebase, landing.commit)) {
    throw new Error(
      `what runs of ${landing.codebase} is ${runs.codebase === landing.codebase ? "its" : `${runs.codebase}'s`} commit ${runs.short}, which does not hold pulse ${job.id}'s commit ${short(landing.commit)} - and no launch that would is waiting.`,
    );
  }
  return runs;
}

/** What a launch holds beyond this pulse, in the order the pulses landed. */
function laterChanges(job: Job, landing: Landed, launch: Launch, jobs: JobRegistry, landedPulses: ReadonlyMap<string, Landed>) {
  const at = (codebase: string) => join(dirname(launch.moduleDir), codebase);
  const later = jobs
    .list()
    .filter((other) => {
      const theirs = landedPulses.get(other.id);
      return (
        other.id !== job.id &&
        theirs !== undefined &&
        theirs.commit !== landing.commit &&
        holdsAcross(
          { codebase: landing.codebase, commit: landing.commit },
          { codebase: theirs.codebase, moduleDir: at(theirs.codebase), commit: theirs.commit },
        ) &&
        holdsAcross({ codebase: theirs.codebase, commit: theirs.commit }, { codebase: launch.codebase, moduleDir: launch.moduleDir, commit: launch.commit })
      );
    })
    .sort((a, b) => a.sequence - b.sequence);
  const key = (spec: PulseSpec) => `${spec.module}:${spec.funcId}`;
  const theirs = new Set(later.flatMap((other) => specsOf(other).map(key)));
  return { later, laterSpecs: specsOf(job).filter((spec) => theirs.has(key(spec))) };
}

function resumedPulse(track: LaunchTrack, job: Job, landing: Landed | undefined): string {
  if (landing === undefined) throw new Error(`turri has no commit for pulse ${job.id}.`);
  const launch = mustHold(track, job, landing);
  const why = launchText(launch);
  return formatPrompt("sentinel/resumed-pulse", {
    codebase: launch.codebase,
    short: launch.short,
    id: launch.id,
    failed: launch.status === "failed",
    job: job.id,
    commit: short(landing.commit),
    builtOn: launch.codebase !== landing.codebase,
    landing: landing.codebase,
    saidWhy: why !== "",
    why,
    runs: launch.status === "failed" ? "" : whatRuns(runningLaunched(launch.codebase), launchedDir(launch)).join("\n"),
  });
}

function resumedCheck(track: LaunchTrack, check: LaunchCheckTarget): string {
  const runs = track.runs(check.module);
  const running = runningLaunched(runs?.codebase ?? check.module);
  if (runs === undefined && running.length === 0) throw new Error(`nothing of ${check.module} runs any more to test check ${check.id} in.`);
  return formatPrompt("sentinel/resumed-check", {
    hasRuns: runs !== undefined,
    codebase: runs?.codebase ?? "",
    short: runs?.short ?? "",
    builtOn: runs !== undefined && runs.codebase !== check.module,
    module: check.module,
    runs: whatRuns(running, runs !== undefined ? launchedDir(runs) : undefined).join("\n"),
  });
}

/** A pulse's functional specs, every case. */
function specsOf(job: Job): PulseSpec[] {
  const cases = job.cases;
  return cases === undefined ? [] : [...cases.add, ...cases.patch, ...cases.again, ...cases.delete];
}

/**
 * What the sentinel tests in, whatever is launched: what turri launched, and nothing it starts itself. Said in every
 * brief - a server it starts from plain_modules would pass on code nobody launched.
 */
export const LAUNCHED_ONLY = formatPrompt("sentinel/launched-only");

/** The folder a launch's code is in: dist/<module>, where it is tried from. */
export function launchedDir(launch: Pick<Launch, "code" | "plainFile" | "codebase">): string {
  return launch.code?.dir ?? distDirFor(projectDirOf(launch.plainFile), launch.codebase);
}

/**
 * What runs of a launch, a line each: where, from where, its output - or that nothing was left running, and the folder it
 * is tried from.
 */
export function whatRuns(running: LaunchedProcess[], from?: string): string[] {
  if (running.length === 0) {
    return [formatPrompt("sentinel/nothing-running", { hasFrom: from !== undefined, from: from ?? "" })];
  }
  return running.map((item) => `  ${item.name}: ${item.url ?? item.command} - in ${item.dir}, its output in ${item.log}`);
}

/** Why a launch was asked for, as the chat is told it: after which pulse landed - none for one a chat asked for. */
const afterPulse = (launch: Launch, job?: Job) => ({
  afterPulse: "pulse" in launch.cause,
  pulse: "pulse" in launch.cause ? (job !== undefined ? pulseName(job) : `pulse ${launch.cause.pulse}`) : "",
});

/**
 * What the chat that asked for a launch is told when a newer one takes its place - superseded as it waited, or ended with
 * the newer one waiting, which stops what it started: it is told the newer one's end instead.
 */
export function replacedNote(launch: Launch, next: Launch, job?: Job): string {
  const { afterPulse: after, pulse } = afterPulse(next, job);
  return formatPrompt("chat/launch-replaced", {
    codebase: launch.codebase,
    short: launch.short,
    id: launch.id,
    superseded: launch.status === "superseded",
    launched: launch.status === "launched",
    next: next.id,
    nextShort: next.short,
    afterPulse: after,
    pulse,
  });
}

/** What a chat is told of a launch that ended - one it asked for, or one after a pulse with the sentinel off. */
export function launchedNote(launch: Launch, job?: Job): string {
  const { afterPulse: after, pulse } = afterPulse(launch, job);
  return formatPrompt("chat/launched", {
    stopped: launch.status === "stopped",
    launched: launch.status === "launched",
    codebase: launch.codebase,
    short: launch.short,
    afterPulse: after,
    pulse,
    already: launch.already === true,
    summary: launch.status === "stopped" ? "" : launchText(launch),
  });
}
