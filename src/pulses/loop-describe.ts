import { basename, resolve } from "node:path";
import { moduleConfigFile, resolveBaseChain } from "../project/index.ts";
import type { JobCases, ScenarioCases, TouchedSpec } from "../plan/index.ts";
import { OLD_RECORDS_WHY } from "./loop-chain.ts";
import type { DriftReport, ModuleStatus, WorkLoop } from "./loop-types.ts";

/** Why nothing runs in a codebase whose code - and conformance tests, where they are wanted - is built from its memento as it is. */
export const UP_TO_DATE = "built from the ***plain as it is";
/** Why nothing starts in a codebase a look ahead planned: its pulses wait for the module to be asked for. */
export const LOOKED_AHEAD = "looked ahead - planned, and nothing starts until regenerate, conform or /regenerate asks for it";
/** What a planned row of a codebase a look ahead planned says first. */
export const LOOKED_AHEAD_NOTE = "Planned by a look ahead: it waits for regenerate, conform or /regenerate to start it.";
/** Why a codebase held for a look ahead has no plan: its ***plain moved since, and only a look ahead plans it. */
export const LOOK_AGAIN = "looked ahead, and the ***plain changed since - look ahead again to plan it, or regenerate it";
/** Why a codebase waits for a testing script being written in the background. */
export const SCRIPT_BEING_WRITTEN = (what: string) => `waiting for its ${what}, which is being written`;
/** Why a codebase waits where modules name their testing scripts in files of their own and it has none: the note says which file names which. */
export const NO_OWN_SCRIPT =
  "waiting for a unit testing script of its own - write one for its stack (implement-unit-testing-script), named in its own config file.";
export const NO_PLAN = "the planner found no way to cut the work into pulses that hold together";

/** What a job does, in a few words: its cases, each functional spec by its func-id - with its module, a module below's. */
export function casesText(cases: JobCases): string {
  const named = (specs: TouchedSpec[]) => specs.map((spec) => (spec.module !== undefined ? `${spec.module}:${spec.funcId}` : spec.funcId)).join(", ");
  const parts = [
    ...(cases.fresh ? ["sets the project up"] : []),
    ...(cases.add.length > 0 ? [`adds ${named(cases.add)}`] : []),
    ...(cases.patch.length > 0 ? [`changes ${named(cases.patch)}`] : []),
    ...(cases.again.length > 0 ? [`regenerates ${named(cases.again)} again`] : []),
    ...(cases.delete.length > 0 ? [`takes out ${named(cases.delete)}`] : []),
  ];
  return parts.length > 0 ? parts.join(", ") : "no functional spec - reqs or definitions only";
}

function conformanceLines(module: string, cases: JobCases): string[] {
  const name = (touched: TouchedSpec) => `${touched.module ?? module}:${touched.funcId}`;
  const why: Record<NonNullable<ScenarioCases["codeChanged"]>, string> = {
    text: "its code changed",
    again: "its code was regenerated again",
    concept: "a concept it uses changed",
  };
  const counted = (spec: ScenarioCases): string => {
    const parts = [
      ...(spec.added.length > 0 ? [`${spec.added.length} added`] : []),
      ...(spec.changed.length > 0 ? [`${spec.changed.length} changed`] : []),
      ...(spec.removed.length > 0 ? [`${spec.removed.length} removed`] : []),
      ...(spec.rewritten.length > 0 ? [`written again from scratch - ${spec.rewritten.length} to write anew`] : []),
      ...(spec.codeChanged !== undefined ? [`${why[spec.codeChanged]} - ${spec.unchanged.length} to run on it`] : []),
    ];
    return parts.length > 0 ? parts.join(", ") : "its text changed";
  };
  const rows: Array<[string, string]> =
    cases.scenarios !== undefined
      ? cases.scenarios.map((spec): [string, string] => [
          name(spec),
          cases.delete.some((gone) => name(gone) === name(spec)) ? `taken out - its tests go (${spec.removed.length} removed)` : counted(spec),
        ])
      : [
          ...cases.add.map((touched): [string, string] => [name(touched), "scenarios to write tests for"]),
          ...cases.patch.map((touched): [string, string] => [name(touched), "its text or its scenarios changed"]),
          ...cases.again.map((touched): [string, string] => [name(touched), "its code was regenerated again"]),
          ...cases.delete.map((touched): [string, string] => [name(touched), "taken out - its tests go"]),
        ];
  if (rows.length === 0) return ["    the test reqs or what they are written against changed"];
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, why]) => `    ${name.padEnd(width)}   ${why}`);
}

/** What is left to regenerate, as the conversation and the command line read it. */
export function describeDrift(reports: DriftReport[]): string {
  if (reports.length === 0) return "Nothing to look at: no module of that memento.";
  const cases = (work: JobCases) => casesText(work);
  const regenerated = reports.every(
    (report) => report.code === null && (report.conformance === null || report.conformance === undefined) && (report.renames ?? []).length === 0,
  );
  const settled = reports.every((report) => report.running === undefined && report.why === undefined && report.startOver === undefined);
  const verdict = regenerated && settled ? "\nFully regenerated: every codebase is regenerated from the memento as it is, and nothing is regenerating." : "";
  return (
    reports
      .map((report) => {
        const lines = [`${report.module} (${basename(report.plainFile)}):`];
        if (report.code === null) lines.push("  code: regenerated from the memento as it is - no drift");
        else if (report.code !== undefined) lines.push(`  code: drifted from the memento - to regenerate: ${cases(report.code)}`);
        if (report.conformance === null) lines.push("  conformance tests: written for what is built - no drift");
        else if (report.conformance !== undefined) {
          lines.push(
            report.conformanceOnly !== undefined
              ? `  conformance tests: to write or change - conform asked for ${report.conformanceOnly.join(", ")} alone: the others wait for conform with no names, or the module asked for again`
              : "  conformance tests: to write or change - written once the code is built, or now with conform",
            ...conformanceLines(report.module, report.conformance),
          );
        } else
          lines.push(
            report.conformanceOff === true
              ? "  conformance tests: off (conformance-tests: false) - none written or run"
              : "  conformance tests: none written here",
          );
        for (const rename of report.renames ?? []) lines.push(`  renames ${rename} - the records and the tests' labels only, nothing regenerated`);
        if (report.baseFolder !== undefined) lines.push(`  ${report.baseFolder}`);
        if (report.running !== undefined) lines.push(`  regenerating now: pulse ${report.running.jobId} - ${report.running.title}`);
        if (report.why !== undefined) lines.push(`  ${report.why}`);
        if (report.takingOut !== undefined) {
          const n = `${report.takingOut.length} functional spec${report.takingOut.length === 1 ? "" : "s"}`;
          lines.push(
            report.takenOut === true
              ? `  regenerated from scratch: their code taken out, ${n} still to build again`
              : `  regenerated from scratch: the next pulse takes out the code of ${n}, and the pulses build ${report.takingOut.length === 1 ? "it" : "them"} again`,
          );
        }
        if (report.codeMap !== undefined && report.codeMap.length > 0) {
          lines.push("  where the code of each functional spec is (the code map):");
          for (const { spec, files } of report.codeMap) {
            lines.push(`    ${spec}:`);
            for (const { file, what } of files) lines.push(`      ${file}${what !== "" ? ` - ${what}` : ""}`);
          }
        }
        if (report.startOver !== undefined) {
          lines.push(
            report.startOver.old === true
              ? `  it has to be regenerated from scratch, with its whole chain, before anything more is regenerated there: ${OLD_RECORDS_WHY(report.startOver.codebases)}`
              : `  it has to be regenerated from scratch on ${report.startOver.base.join(", ")} before anything more is regenerated there`,
          );
        }
        return lines.join("\n");
      })
      .join("\n") + verdict
  );
}

export function takeOutNote(reports: DriftReport[]): string {
  return reports
    .filter((report) => report.takingOut !== undefined)
    .map((report) => {
      const specs = report.takingOut!;
      const files = new Set((report.codeMap ?? []).filter((entry) => specs.includes(entry.spec)).flatMap((entry) => entry.files.map((file) => file.file)));
      return `${report.module}: ${specs.length} functional spec${specs.length === 1 ? "" : "s"} taken out of ${files.size} file${files.size === 1 ? "" : "s"}, then built again; code no memento describes is kept.`;
    })
    .join("\n");
}

/** Nothing runs, is planned or is waiting there, as its code is built from its memento as it is. */
export function isUpToDate(status: ModuleStatus): boolean {
  return status.why === UP_TO_DATE && status.running === undefined && status.planned.length === 0 && status.startOver === undefined;
}

export async function bringUpOrRegenerateAgain(loop: WorkLoop, cwd: string, plainFile: string, options: { model?: string } = {}): Promise<ModuleStatus[]> {
  const statuses = await loop.bringUp(plainFile, options);
  if (statuses.length === 0 || !statuses.every(isUpToDate)) return statuses;
  const tip = resolveBaseChain(resolve(cwd, plainFile), [], undefined, { allowNoFunctionalities: true }).at(-1)!;
  if (tip.funcIds.length === 0) return statuses;
  return loop.regenerateAgain(
    plainFile,
    tip.funcIds.map((funcId) => `${tip.moduleName}:${funcId}`),
    options,
  );
}

export function describeModules(statuses: ModuleStatus[], options: { for?: "chat" | "command line" } = {}): string {
  if (statuses.length === 0) return "Nothing is being built.";
  const startOver = (status: ModuleStatus): string[] => {
    if (status.startOver === undefined) return [];
    const { base, codebases } = status.startOver;
    if (status.startOver.old === true) {
      return options.for === "command line"
        ? [`  turri regenerate ${basename(status.plainFile)} --start-over regenerates it from scratch, with its whole chain`]
        : [
            `  Ask the user whether to regenerate ${status.module} from scratch, with its whole chain, and say why: ${codebases.join(", ")} ` +
              `${codebases.length === 1 ? "was" : "were"} built when functional specs were numbered, before they had func-ids, so nothing more ` +
              "can be built on it - its code and conformance tests are taken out, kept in its history, and every module of the chain " +
              `is built again from the bottom. Only if they agree, call regenerate with ${basename(status.plainFile)} and from_scratch: "chain".`,
          ];
    }
    return options.for === "command line"
      ? [`  turri regenerate ${basename(status.plainFile)} --start-over starts ${codebases.join(", ")} over`]
      : [
          `  Ask the user whether to start ${codebases.join(", ")} over, and say why: ${codebases.join(", ")} was built without ` +
            `${base.join(", ")}, so no change to its code can bring ${base.join(", ")} in - its code and conformance ` +
            "tests are taken out, kept in its history, and built again from the bottom of the chain. Only if they agree, " +
            `call regenerate with ${basename(status.plainFile)} and from_scratch: "module".`,
        ];
  };
  return statuses
    .map((status) => {
      if (isUpToDate(status))
        return `${status.module} is up to date: its code is built from the ***plain as it is now in ${basename(status.plainFile)}, so there is nothing to regenerate.`;
      const lines = [
        `${status.module} (${basename(status.plainFile)}${status.configModule !== undefined ? `, built with ${moduleConfigFile(status.configModule)}` : ""}):`,
      ];
      if (status.running !== undefined) {
        lines.push(`  running: pulse ${status.running.jobId} - ${status.running.title}`);
        for (const why of status.running.steered ?? []) lines.push(`    ⇢ steered: ${why} - its agent was told, and it lands the ***plain as it is now there`);
      }
      for (const rename of status.renames ?? [])
        lines.push(`  renames ${rename} once the running pulse ends - the records and the tests' labels, nothing regenerated`);
      status.planned.forEach((job, index) =>
        lines.push(
          job.afterCode === true
            ? `  ${index + 1}. conformance tests${job.specs !== undefined && job.specs.length > 0 ? ` of ${job.specs.join(", ")}` : ""} - planned once the code is built`
            : job.planning === true
              ? `  ${index + 1}. ${job.track === "conformance" ? "conformance tests: " : ""}${job.title} - being planned into pulses`
              : `  ${index + 1}. ${job.track === "conformance" ? "conformance tests: " : ""}${job.title} - ${casesText(job.cases)}`,
        ),
      );
      if (status.planNotes !== undefined) lines.push("  where the plan fell back:", ...status.planNotes.map((note) => `    - ${note}`));
      if (status.why !== undefined)
        lines.push(
          options.for === "command line" && status.why === LOOKED_AHEAD
            ? `  looked ahead - planned, nothing started: turri regenerate ${basename(status.plainFile)} runs it, planning it again as it starts`
            : `  ${status.why}`,
        );
      if (status.conformanceNote !== undefined) lines.push(`  ${status.conformanceNote}`);
      lines.push(...startOver(status));
      return lines.join("\n");
    })
    .join("\n");
}
