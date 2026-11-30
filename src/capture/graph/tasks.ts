import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onModelEvent } from "../../regenerate/activity.ts";
import { record, type LedgerPlace } from "../../regenerate/ledger.ts";
import { slashed } from "../../regenerate/paths.ts";
import { captureDir } from "../state.ts";
import type { Fragment } from "./graph.ts";

/**
 * Each task's result in a file of its own, under the hash of its inputs - its prompt and its model among them - written
 * once by the task that made it (docs/capture.md, "Debugging it"). A capture run again finds what is there and runs only
 * the tasks whose inputs changed; concurrent tasks never share a file; nothing is rewritten as more answers come. Each
 * task is a fact in the ledger: its model, its hash, its file, its cost and time, and every check that sent it back.
 */

/** What a task spent and went through, filled in as it runs. */
export interface Meter {
  cost: number;
  sentBack: number;
  problems: string[];
  /** The file its agent's session was saved to, in debug mode. */
  session?: string;
}

export interface TaskRecord<T> {
  task: string;
  step: string;
  hash: string;
  model?: string;
  ok: boolean;
  value: T;
  fragment?: Fragment;
  ms: number;
  cost: number;
  sentBack: number;
  problems?: string[];
  session?: string;
  at: string;
}

export interface TaskSpec {
  step: string;
  /** Readable and stable: `card chunk:src/calc.py`. */
  task: string;
  /** Everything it is given - its whole prompt and context, the files it reads - as it is hashed. */
  inputs: unknown;
  model?: string;
}

/** A stable hash of any JSON value. */
export function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function slug(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
}

export class TaskStore {
  readonly dir: string;
  private readonly place: LedgerPlace;
  /** Every task run or found in this capture, by its file: what the guide and the report read. */
  readonly records: Array<TaskRecord<unknown> & { cached: boolean; file: string }> = [];

  /** Tasks whose stored results are not read back but run again - by a part of their name, `card src/cli.py`. */
  private readonly again: string[];

  constructor(plainDir: string, again: string[] = []) {
    this.dir = join(captureDir(plainDir), "tasks");
    this.place = { project: plainDir };
    this.again = again;
  }

  fileOf(spec: TaskSpec, hash: string): string {
    return join(this.dir, slug(spec.step), `${slug(spec.task)}.${hash.slice(0, 12)}.json`);
  }

  /** The result of a task: the stored one when its inputs are unchanged, else run, stored and recorded. */
  async run<T>(spec: TaskSpec, work: (meter: Meter) => Promise<{ value: T; fragment?: Fragment; ok?: boolean }>): Promise<TaskRecord<T> & { cached: boolean; file: string }> {
    const hash = hashOf({ step: spec.step, task: spec.task, model: spec.model ?? null, inputs: spec.inputs });
    const file = this.fileOf(spec, hash);
    const relative = slashed(file.slice(this.dir.length + 1));
    if (existsSync(file) && !this.again.some((name) => spec.task.includes(name))) {
      try {
        const found = JSON.parse(readFileSync(file, "utf8")) as TaskRecord<T>;
        if (found.hash === hash) {
          const kept = { ...found, cached: true, file };
          this.records.push(kept as TaskRecord<unknown> & { cached: boolean; file: string });
          record({ kind: "capture.task", task: spec.task, step: spec.step, ...(spec.model !== undefined ? { model: spec.model } : {}), hash: hash.slice(0, 12), file: relative, ms: 0, cost: 0, cached: true, sentBack: 0, ok: found.ok }, this.place);
          return kept;
        }
      } catch {
        /* a file that cannot be read is run again */
      }
    }
    const meter: Meter = { cost: 0, sentBack: 0, problems: [] };
    const started = Date.now();
    const done = await work(meter);
    const result: TaskRecord<T> = {
      task: spec.task,
      step: spec.step,
      hash,
      ...(spec.model !== undefined ? { model: spec.model } : {}),
      ok: done.ok ?? true,
      value: done.value,
      ...(done.fragment !== undefined ? { fragment: done.fragment } : {}),
      ms: Date.now() - started,
      cost: meter.cost,
      sentBack: meter.sentBack,
      ...(meter.problems.length > 0 ? { problems: meter.problems } : {}),
      ...(meter.session !== undefined ? { session: meter.session } : {}),
      at: new Date().toISOString(),
    };
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(result, null, 1)}\n`);
    renameSync(`${file}.tmp`, file);
    const kept = { ...result, cached: false, file };
    this.records.push(kept as TaskRecord<unknown> & { cached: boolean; file: string });
    record(
      {
        kind: "capture.task",
        task: spec.task,
        step: spec.step,
        ...(spec.model !== undefined ? { model: spec.model } : {}),
        hash: hash.slice(0, 12),
        file: relative,
        ms: result.ms,
        cost: Math.round(result.cost * 1e6) / 1e6,
        cached: false,
        sentBack: result.sentBack,
        ok: result.ok,
        ...(meter.problems.length > 0 ? { problems: meter.problems.slice(0, 8).map((problem) => problem.slice(0, 300)) } : {}),
        ...(meter.session !== undefined ? { session: meter.session } : {}),
      },
      this.place,
    );
    return kept;
  }
}

/**
 * How many agents of one model tier work at once: more as they succeed, half as many when the provider pushes back -
 * a retry for overload or rate - instead of a fixed `--parallel` (docs/capture.md, "The principles").
 */
export class Pacer {
  private limit: number;
  private readonly max: number;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(start: number, max: number) {
    this.limit = start;
    this.max = max;
  }

  get allowed(): number {
    return Math.floor(this.limit);
  }

  pushBack(): void {
    this.limit = Math.max(1, this.limit / 2);
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    while (this.running >= Math.floor(this.limit)) await new Promise<void>((go) => this.waiting.push(go));
    this.running += 1;
    try {
      const result = await work();
      this.limit = Math.min(this.max, this.limit + 1 / Math.max(1, this.limit));
      return result;
    } finally {
      this.running -= 1;
      // A limit that grew lets more through at once; each one woken checks again.
      for (let free = Math.max(1, Math.floor(this.limit) - this.running); free > 0 && this.waiting.length > 0; free -= 1) this.waiting.shift()!();
    }
  }
}

/** One pacer a model, pushed back when that model's provider asks for a retry. Returns them and what stops listening. */
export function pacers(start: number, max: number, overruled?: number): { of: (model: string | undefined) => Pacer; stop: () => void } {
  const byModel = new Map<string, Pacer>();
  const of = (model: string | undefined) => {
    const key = (model ?? "default").replace(/:[a-z]+$/, "");
    let pacer = byModel.get(key);
    if (pacer === undefined) {
      pacer = overruled !== undefined ? new Pacer(overruled, overruled) : new Pacer(start, max);
      byModel.set(key, pacer);
    }
    return pacer;
  };
  const stop = onModelEvent((event) => {
    if (event.kind === "provider_retry" && overruled === undefined) of(event.model).pushBack();
  });
  return { of, stop };
}
