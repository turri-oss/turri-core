import { resolve } from "node:path";
import type { ScriptKind } from "../project/index.ts";

/**
 * The testing scripts being written in the background - by a skill run cultivate started (docs/skills-and-gates.md): while
 * one is, the work loop holds the modules that need it, rather than fail their pulses for the script they lack, and it
 * looks at them again once the run ends. On `globalThis`, as the chat's scope is: pi's own loader may load this file twice.
 */
export interface ScriptBeingWritten {
  /** The project's folder. */
  project: string;
  kind: ScriptKind;
  /** The module whose config file it is named in, when the run was for one: its own, or one it requires. */
  configModule?: string;
}

interface Writing {
  runs: Set<ScriptBeingWritten>;
  ended: Set<() => void>;
}

const KEY = Symbol.for("turri.scriptsBeingWritten");
const writing = (): Writing => ((globalThis as Record<symbol, Writing | undefined>)[KEY] ??= { runs: new Set(), ended: new Set() });

/** A script being written from now: what it returns says it is no longer, written or not. */
export function writingScript(run: ScriptBeingWritten): () => void {
  const entry = { ...run, project: resolve(run.project) };
  writing().runs.add(entry);
  return () => {
    if (!writing().runs.delete(entry)) return;
    tell();
  };
}

/** Each listener told that a testing script may have changed. */
function tell(): void {
  for (const listener of [...writing().ended]) {
    try {
      listener();
    } catch {
      /* what listens never stops the run's end */
    }
  }
}

/**
 * A testing script written or edited outside a run that writes one - by a chat's agent, or the sentinel fixing it: told
 * as a run's end is, so a codebase that halted on the script is looked at again.
 */
export function testingScriptChanged(): void {
  tell();
}

/** Whether a script of this kind is being written for a module of this project built with this module's config file - one written for none is anyone's. */
export function scriptBeingWritten(project: string, kind: ScriptKind, configModule?: string): boolean {
  const folder = resolve(project);
  return [...writing().runs].some(
    (run) => run.project === folder && run.kind === kind && (run.configModule === undefined || configModule === undefined || run.configModule === configModule),
  );
}

/** The kinds of testing script being written for a project now, for any of its modules. */
export function scriptsBeingWrittenIn(project: string): ScriptKind[] {
  const folder = resolve(project);
  return [...new Set([...writing().runs].filter((run) => run.project === folder).map((run) => run.kind))];
}

/**
 * Once no testing script is being written for a project - at once when none is: each run that writes one ended, its
 * script on disk or not - or `signal` aborts, which rejects.
 */
export function scriptsWritten(project: string, signal?: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(signal.reason ?? new Error("aborted"));
    if (scriptsBeingWrittenIn(project).length === 0) return done();
    const stop = onScriptRunEnded(() => {
      if (scriptsBeingWrittenIn(project).length > 0) return;
      settle();
      done();
    });
    const aborted = () => {
      settle();
      fail(signal!.reason ?? new Error("aborted"));
    };
    const settle = () => {
      stop();
      signal?.removeEventListener("abort", aborted);
    };
    signal?.addEventListener("abort", aborted, { once: true });
  });
}

/** Told each time a run writing a script ends, or a script is changed (`testingScriptChanged`). Returns what stops it. */
export function onScriptRunEnded(listener: () => void): () => void {
  writing().ended.add(listener);
  return () => writing().ended.delete(listener);
}
