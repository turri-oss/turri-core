import type { JobCases, ScenarioCases, ScenarioRef, TouchedSpec } from "./drift.ts";
import { scenarioLabel } from "./test-kinds.ts";
import { formatPrompt } from "../prompts/index.ts";

/**
 * What a job's agents are told to do, by its cases - see docs/regenerating.md. A job's functional specs each fall in
 * one case - fresh, added, changed (patched), regenerated again, taken out - or, with none touched, the job is
 * mechanical. The coding agent and the conformance agent are each told, case by case, exactly what to do with the
 * functional specs of that case; their reviewers, what to hold each to. A job holding several cases gets a section
 * for each.
 */

/** Functional specs, each by its func-id - with the module it belongs to, a func-id being unique in its module only - and its first line. */
const named = (specs: TouchedSpec[]) =>
  specs.map((spec) => `${spec.module !== undefined ? `\`${spec.module}:${spec.funcId}\`` : `\`${spec.funcId}\``} (${spec.text})`).join("; ");

/** A rendered block as the lines it is: none when it is empty. */
const lines = (text: string): string[] => (text === "" ? [] : text.split("\n"));

/** The flag for each case a job holds, and its functional specs, named - as the cases prompts take them. */
const caseValues = (cases: JobCases) => ({
  adds: cases.add.length > 0,
  added: named(cases.add),
  patches: cases.patch.length > 0,
  patched: named(cases.patch),
  again: cases.again.length > 0,
  regenerated: named(cases.again),
  deletes: cases.delete.length > 0,
  deleted: named(cases.delete),
});

/**
 * What the coding agent does, case by case. `fromBase`: the codebase started from a base folder - nothing is built from
 * the memento, but the folder is not empty, and a project in it is built on, never set up anew. `inPlace`: it is
 * a folder built into, holding the person's application - which is built on, never set up anew.
 */
export function codeCasesBlock(cases: JobCases, fromBase = false, inPlace = false, agentTesting = false): string[] {
  const { adds, added, patches, patched, again, regenerated, deletes, deleted } = caseValues(cases);
  return lines(
    formatPrompt("regenerate/code-cases", {
      agentTesting,
      freshInPlace: cases.fresh === true && inPlace,
      freshFromBase: cases.fresh === true && fromBase && !inPlace,
      fresh: cases.fresh === true && !fromBase && !inPlace,
      adds,
      added,
      patches,
      patched,
      again,
      regenerated,
      deletes,
      deleted,
      mechanical: cases.mechanical === true,
    }),
  );
}

/** What the unit reviewer holds the work to, case by case - in place of its checks, when the job is mechanical. */
export function codeReviewCasesBlock(cases: JobCases): string[] {
  const { adds, added, patches, patched, again, regenerated, deletes, deleted } = caseValues(cases);
  return lines(
    formatPrompt("regenerate/code-review-cases", {
      mechanical: cases.mechanical === true,
      adds,
      added,
      patches,
      patched,
      again,
      regenerated,
      deletes,
      deleted,
    }),
  );
}

/** Scenarios, each by the label its tests carry. */
const labelled = (spec: ScenarioCases, scenarios: ScenarioRef[], module: string) =>
  scenarios.map((scenario) => `"${scenarioLabel(scenario.kind, scenario.id, spec.module ?? module, spec.funcId)}"`).join("; ");

/**
 * What the conformance agent does with each functional spec, scenario by scenario - each scenario named by the label its
 * tests carry - and, where the code moved under unchanged scenarios, what to do with their tests.
 */
function scenarioCases(specs: ScenarioCases[], module: string): string {
  const each = specs.map((spec) =>
    formatPrompt("regenerate/scenario-case", {
      spec: `${spec.module ?? module}:${spec.funcId}`,
      text: spec.text,
      anyAdded: spec.added.length > 0,
      added: labelled(spec, spec.added, module),
      anyChanged: spec.changed.length > 0,
      changed: labelled(spec, spec.changed, module),
      anyRewritten: spec.rewritten.length > 0,
      rewritten: labelled(spec, spec.rewritten, module),
      anyRemoved: spec.removed.length > 0,
      removed: labelled(spec, spec.removed, module),
      anyUnchanged: spec.unchanged.length > 0,
      unchanged: labelled(spec, spec.unchanged, module),
      codeChanged: spec.codeChanged !== undefined,
      textChanged: spec.codeChanged === "text",
      regeneratedAgain: spec.codeChanged === "again",
      conceptChanged: spec.codeChanged === "concept",
    }),
  );
  return formatPrompt("regenerate/scenario-cases", {
    specs: each.join("\n"),
    codeChanged: specs.some((spec) => spec.codeChanged !== undefined),
    rewritten: specs.some((spec) => spec.rewritten.length > 0),
  });
}

/** What the conformance agent does, case by case - scenario by scenario, when the job has them. */
export function conformanceCasesBlock(cases: JobCases, module = "", agentTesting = false): string[] {
  const byScenario = cases.scenarios !== undefined && cases.scenarios.length > 0;
  const { adds, added, patches, patched, again, regenerated, deletes, deleted } = caseValues(cases);
  return lines(
    formatPrompt("regenerate/conformance-cases", {
      agentTesting,
      fresh: cases.fresh === true,
      byScenario,
      scenarios: byScenario ? scenarioCases(cases.scenarios!, module) : "",
      // By scenario, the job is told nothing more.
      adds: !byScenario && adds,
      added,
      patches: !byScenario && patches,
      patched,
      again: !byScenario && again,
      regenerated,
      deletes: !byScenario && deletes,
      deleted,
      mechanical: !byScenario && cases.mechanical === true,
    }),
  );
}

/** What the conformance test reviewer holds the tests to: scenario by scenario - or, when the job is mechanical, in place of its checks. */
export function conformanceReviewCasesBlock(cases: JobCases, module = ""): string[] {
  const all = (pick: (spec: ScenarioCases) => ScenarioRef[]) =>
    (cases.scenarios ?? []).flatMap((spec) => (pick(spec).length > 0 ? [labelled(spec, pick(spec), module)] : [])).join("; ");
  const kept = all((spec) => (spec.codeChanged === undefined ? spec.unchanged : []));
  const rerun = all((spec) => (spec.codeChanged !== undefined ? spec.unchanged : []));
  const removed = all((spec) => spec.removed);
  const rewritten = all((spec) => spec.rewritten);
  return lines(
    formatPrompt("regenerate/conformance-review-cases", {
      mechanical: cases.mechanical === true,
      byScenario: cases.scenarios !== undefined && cases.scenarios.length > 0,
      anyRewritten: rewritten !== "",
      rewritten,
      anyKept: kept !== "",
      kept,
      anyRerun: rerun !== "",
      rerun,
      anyRemoved: removed !== "",
      removed,
    }),
  );
}
