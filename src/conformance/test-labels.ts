import { listFiles } from "../codebase/index.ts";
import type { MarshalledPlainSource } from "../plain/index.ts";
import { type TestedSpec, missingTestLabels, labelsPrompt, testedSpecsOf, labelsPromptFor, orphanedLabels, orphansPrompt } from "../plan/index.ts";

/** A single functional spec needs its own labels. A diff needs the whole suite, including tests the agent did not change. */
export function labelIssue(
  dir: string,
  moduleName: string,
  touched: TestedSpec[],
  single: string | undefined,
  recorded: MarshalledPlainSource | undefined,
): { problems: string[]; repair(): { stage: string; prompt: string } } | undefined {
  if (single !== undefined) {
    const missing = missingTestLabels(dir, moduleName, touched[0]!);
    if (!missing.length) return undefined;
    return {
      problems: missing,
      repair() {
        const empty = listFiles(dir).length === 0;
        return {
          stage: empty ? "no tests in the tests folder - the conformance agent writes them" : "labelling the tests of the scenarios",
          prompt: labelsPrompt(moduleName, single, missing, empty),
        };
      },
    };
  }
  const key = (item: TestedSpec) => `${item.module ?? moduleName}:${item.funcId}`;
  const changed = new Set(touched.map(key));
  const suite = testedSpecsOf(recorded);
  const others = suite.filter((item) => !changed.has(key(item)));
  const pending = [...touched, ...others]
    .map((item) => ({ ...item, missing: missingTestLabels(dir, moduleName, item) }))
    .filter((item) => item.missing.length > 0);
  if (pending.length)
    return {
      problems: pending.flatMap((item) => item.missing),
      repair: () => ({
        stage: `labelling the tests of the scenarios of ${pending.map(key).join(", ")}, which the change touches`,
        prompt: labelsPromptFor(moduleName, pending, listFiles(dir).length === 0),
      }),
    };
  if (recorded === undefined) return undefined;
  const orphans = orphanedLabels(dir, moduleName, suite);
  if (!orphans.length) return undefined;
  return {
    problems: orphans.map((orphan) => `${orphan.file} is labelled "${orphan.label}", which names nothing the tests are written for.`),
    repair: () => ({
      stage: `${orphans.length} label${orphans.length === 1 ? "" : "s"} in the tests name${orphans.length === 1 ? "s" : ""} nothing they are written for - the conformance agent removes or relabels them`,
      prompt: orphansPrompt(orphans),
    }),
  };
}
