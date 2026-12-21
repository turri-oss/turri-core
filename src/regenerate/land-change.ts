import { type MarshalledPlainSource, FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS } from "../plain/index.ts";
import {
  specKey,
  diffFiles,
  mapPulse,
  readTakeOut,
  writeCodeRecord,
  withoutSpecs,
  readCodeMap,
  writeCodeMap,
  withoutGone,
  writeTakeOut,
  takeOutTests,
  landWork,
} from "../codebase/index.ts";
import { type JobCases, summarizeDiff } from "../plan/index.ts";
import type { MementoSnapshot } from "./plain-diff.ts";

/** The functional specs a change touches - added, changed or taken out of `before` to `after` - as `module:func-id`. */
function touchedSpecs(before: MarshalledPlainSource, after: MarshalledPlainSource, moduleName: string): { built: string[]; taken: string[] } {
  const items = (tree: MarshalledPlainSource) => {
    const byKey = new Map<string, string>();
    for (const item of (tree[FUNCTIONAL_REQUIREMENTS] as Array<{ id?: string }> | undefined) ?? [])
      byKey.set(specKey(moduleName, item.id ?? ""), JSON.stringify(item));
    for (const item of (tree[BASE_FUNCTIONAL_SPECS] as Array<{ id?: string; module?: string }> | undefined) ?? [])
      byKey.set(specKey(item.module ?? moduleName, item.id ?? ""), JSON.stringify(item));
    return byKey;
  };
  const was = items(before);
  const now = items(after);
  return { built: [...now].filter(([key, text]) => was.get(key) !== text).map(([key]) => key), taken: [...was.keys()].filter((key) => !now.has(key)) };
}

/** Commit the code, its map and the remaining rebuild work together. The steered target, if any, is authoritative. */
export function landChange({
  buildDir,
  moduleName,
  before,
  target,
  files,
  claims,
  cases,
  diff,
  ahead,
  rebuilding,
  takeOut,
}: {
  buildDir: string;
  moduleName: string;
  before: MarshalledPlainSource;
  target: MarshalledPlainSource;
  files: ReturnType<typeof diffFiles>;
  claims: Parameters<typeof mapPulse>[1]["claims"];
  cases?: JobCases;
  diff: string;
  ahead?: MementoSnapshot["ahead"];
  rebuilding: ReturnType<typeof readTakeOut>;
  takeOut?: { account: string; tests: string };
}) {
  writeCodeRecord(buildDir, target);
  // Where each functional spec's code is: the files the diff changed, what the agent said each added.
  const key = (spec: { funcId: string; module?: string }) => specKey(spec.module ?? moduleName, spec.funcId);
  const touched =
    cases !== undefined
      ? { built: [...cases.add, ...cases.patch, ...cases.again].map(key), taken: cases.delete.map(key) }
      : touchedSpecs(before, target, moduleName);
  // Built again: what the map said of their code before is the old code's, gone.
  const rebuilt = rebuilding?.specs.filter((spec) => touched.built.includes(spec)) ?? [];
  const mapped = mapPulse(withoutSpecs(readCodeMap(buildDir), rebuilt), {
    files: [...files.added, ...files.changed],
    built: touched.built,
    taken: touched.taken,
    claims,
  });
  writeCodeMap(buildDir, withoutGone(mapped, buildDir));
  // The rebuild goes on without what this pulse built (writeCodeRecord took it off), taken out from now on - nor builds
  // a functional spec the ***plain no longer has: the last pulse of it takes the marker away.
  const left = readTakeOut(buildDir);
  const wanted = ahead !== undefined ? new Set(ahead.flatMap((end) => [...touchedSpecs({}, end.tree, end.module).built])) : undefined;
  if (left !== undefined) writeTakeOut(buildDir, { ...left, specs: left.specs.filter((each) => wanted === undefined || wanted.has(each)), takenOut: true });
  if (takeOut !== undefined) takeOutTests(takeOut.tests);
  // The take-out and the build: one commit, the take-out's account in it.
  if (takeOut !== undefined)
    landWork(
      buildDir,
      `take out and build again: ${moduleName}`,
      [takeOut.account !== "" ? `Taken out: ${takeOut.account}` : "", diff].filter(Boolean).join("\n\n"),
    );
  else landWork(buildDir, `plain diff: ${summarizeDiff(diff)}`, diff);
}
