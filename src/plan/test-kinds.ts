import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS, type MarshalledPlainSource } from "../plain/index.ts";
import { listFiles, readBaseRecord } from "../codebase/index.ts";
import { placeOfCode } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";

/**
 * How the conformance tests are labelled, and how the labels are checked.
 *
 * A functional spec's conformance tests are its scenarios, and nothing else: each conformance scenario and each
 * acceptance scenario of its test plain file is carried out by at least one test that does what it says. No test is
 * invented beside them. A functional spec with no scenarios has no conformance tests.
 *
 * Each is labelled where anyone reading the tests can see it - a comment the harness looks for - so which functional
 * spec a file tests, and which scenario a test carries out, never has to be guessed:
 * - a file: `conformance tests of <module>:<func-id>`, one line for each functional spec it tests;
 * - a test: `conformance scenario <scenario-id> of <module>:<func-id>` or `acceptance scenario <scenario-id> of
 *   <module>:<func-id>`, right above it.
 */

/** A scenario as the conformance agent is given it: its id, and its text. */
export interface Scenario {
  id: string;
  text: string;
}

/**
 * A functional spec's scenarios: those its conformance tests carry out. `module`: a module below's - the tip's suite holds
 * the tests of the whole chain - else the codebase's own.
 */
export interface TestedSpec {
  funcId: string;
  module?: string;
  conformance: Scenario[];
  acceptance: Scenario[];
}

export type ScenarioKind = "conformance" | "acceptance";

/** The label of a file of a functional spec's conformance tests. */
export function conformanceLabel(module: string, funcId: string): string {
  return `conformance tests of ${module}:${funcId}`;
}

/** The label right above a test that carries out a scenario. */
export function scenarioLabel(kind: ScenarioKind, scenarioId: string, module: string, funcId: string): string {
  return `${kind} scenario ${scenarioId} of ${module}:${funcId}`;
}

/** Every scenario of a functional spec, each with its kind, in its file's order: the conformance ones, then the acceptance ones. */
export function scenariosOf(spec: TestedSpec): Array<Scenario & { kind: ScenarioKind }> {
  return [
    ...spec.conformance.map((scenario) => ({ ...scenario, kind: "conformance" as const })),
    ...spec.acceptance.map((scenario) => ({ ...scenario, kind: "acceptance" as const })),
  ];
}

/** A scenario as the agents are given it: its label, and its text under it. */
export function scenarioText(module: string, funcId: string, scenario: Scenario & { kind: ScenarioKind }): string {
  return `${scenarioLabel(scenario.kind, scenario.id, module, funcId)}:\n${scenario.text.trim()}`;
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ");
}

/**
 * What is missing from the labelling of a functional spec's tests: the file label, when no test file carries it, and each
 * scenario no test is labelled as carrying out.
 */
export function missingTestLabels(testsDir: string, codebase: string, spec: TestedSpec): string[] {
  const module = spec.module ?? codebase;
  const text = normalise(
    listFiles(testsDir)
      .map((file) => {
        try {
          return readFileSync(join(testsDir, file), "utf8");
        } catch {
          return "";
        }
      })
      .join("\n"),
  );
  // Matched on the whole key: the label of `todo:log-in` must not be found in that of `todo:log-in-2`.
  const has = (label: string) => new RegExp(`${normalise(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_]|-[a-z0-9])`).test(text);
  const missing: string[] = [];
  if (!has(conformanceLabel(module, spec.funcId))) missing.push(`No test file is labelled "${conformanceLabel(module, spec.funcId)}".`);
  for (const scenario of scenariosOf(spec)) {
    const label = scenarioLabel(scenario.kind, scenario.id, module, spec.funcId);
    if (!has(label)) missing.push(`No test is labelled "${label}": ${scenario.text.trim().split("\n")[0]}`);
  }
  return missing;
}

/**
 * Sent back when the labels of functional specs are missing - one, or every one a memento change touches: every one that
 * is missing, in one request, so none is asked for in place of another.
 */
export function labelsPromptFor(codebase: string, items: Array<{ funcId: string; module?: string; missing: string[] }>, empty = false): string {
  const pending = items.filter((item) => item.missing.length > 0);
  const names = pending.map((item) => `${item.module ?? codebase}:${item.funcId}`);
  const module = pending[0]?.module ?? codebase;
  const which = names.length === 1 ? `functional spec ${names[0]}` : `functional specs ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const first = pending[0]?.funcId ?? "<func-id>";
  return formatPrompt("regenerate/test-kinds-labels", {
    empty,
    which,
    missing: pending.flatMap((item) => item.missing.map((line) => `- ${line}`)).join("\n"),
    fileLabel: conformanceLabel(module, first),
    conformanceLabel: scenarioLabel("conformance", "<scenario-id>", module, first),
    acceptanceLabel: scenarioLabel("acceptance", "<scenario-id>", module, first),
  });
}

/**
 * The functional specs of a tree of what conformance tests are written for, with their scenarios - those of the modules
 * below with their module, the codebase's own after them.
 */
export function testedSpecsOf(tree: MarshalledPlainSource | null | undefined): TestedSpec[] {
  type Carrier = { id?: string; module?: string; [CONFORMANCE_TESTS]?: Scenario[]; [ACCEPTANCE_TESTS]?: Scenario[] };
  const of = (section: string, below: boolean) =>
    ((tree?.[section] as Carrier[] | undefined) ?? []).map((item): TestedSpec => ({
      funcId: item.id ?? "",
      ...(below && item.module !== undefined ? { module: item.module } : {}),
      conformance: (item[CONFORMANCE_TESTS] ?? []).map(({ id, text }) => ({ id, text })),
      acceptance: (item[ACCEPTANCE_TESTS] ?? []).map(({ id, text }) => ({ id, text })),
    }));
  return [...of(BASE_FUNCTIONAL_SPECS, true), ...of(FUNCTIONAL_REQUIREMENTS, false)];
}

const ID = "[a-z0-9]+(?:-[a-z0-9]+)*";
const END = "(?![a-z0-9_]|-[a-z0-9])";

/**
 * The labels in the tests folder that name nothing the tests are written for: a functional spec, or a scenario of one,
 * that `specs` does not have - left over from a scenario or a functional spec taken out or renamed, mistyped, or
 * invented. Each with the file it is in.
 */
export function orphanedLabels(testsDir: string, codebase: string, specs: TestedSpec[]): Array<{ file: string; label: string }> {
  const known = new Set<string>();
  for (const spec of specs) {
    const module = spec.module ?? codebase;
    known.add(conformanceLabel(module, spec.funcId).toLowerCase());
    for (const scenario of scenariosOf(spec)) known.add(scenarioLabel(scenario.kind, scenario.id, module, spec.funcId).toLowerCase());
  }
  const pattern = new RegExp(`\\b(?:conformance tests of|(?:conformance|acceptance) scenario ${ID} of) [\\w./-]+:${ID}${END}`, "gi");
  const found: Array<{ file: string; label: string }> = [];
  for (const file of listFiles(testsDir)) {
    let text: string;
    try {
      text = readFileSync(join(testsDir, file), "utf8");
    } catch {
      continue;
    }
    for (const match of new Set(text.match(pattern) ?? [])) if (!known.has(match.replace(/\s+/g, " ").toLowerCase())) found.push({ file, label: match });
  }
  return found;
}

/** Sent back when labels name nothing the tests are written for. */
export function orphansPrompt(orphans: Array<{ file: string; label: string }>): string {
  return formatPrompt("regenerate/test-kinds-orphans", { orphans: orphans.map((orphan) => `- ${orphan.file}: "${orphan.label}"`).join("\n") });
}

/** Sent back when the labels of one functional spec are missing. */
export function labelsPrompt(module: string, funcId: string, missing: string[], empty = false): string {
  return labelsPromptFor(module, [{ funcId, missing }], empty);
}

/**
 * Conformance tests in the code folder, where they do not belong: they live in the module's tests folder, which the
 * harness runs as the conformance suite. Found by their label, or by a test file under a name or folder that says
 * conformance or acceptance - one written without a label is misplaced all the same. What the codebase started from, its
 * base folder's files (`.turri-base.json`), is never one: it is the person's, kept as it is - docs or prompts that name
 * a label among them.
 */
export function misplacedConformanceTests(codeDir: string): string[] {
  const label = /conformance tests of [a-z0-9_]+:[a-z0-9]|(conformance|acceptance) scenario \S+ of [a-z0-9_]+:[a-z0-9]/i;
  const fromBase = new Set(readBaseRecord(codeDir)?.files ?? []);
  return listFiles(codeDir).filter((file) => {
    if (fromBase.has(file)) return false;
    const parts = file.toLowerCase().split("/");
    const named = parts.some((part) => /conformance|acceptance/.test(part)) && /test/.test(parts.at(-1)!);
    if (named) return true;
    try {
      const text = readFileSync(join(codeDir, file), "utf8");
      return text.length < 500_000 && label.test(text);
    } catch {
      return false;
    }
  });
}

/** An existing application may itself test conformance or document our labels. Only challenge files that
 * first match during this pulse. Keep the starting set fixed across corrections, reviews and steers. */
export function watchMisplacedTests(codeDir: string): () => string[] {
  if (placeOfCode(codeDir) === undefined) return () => misplacedConformanceTests(codeDir);
  const existing = new Set(misplacedConformanceTests(codeDir));
  return () => misplacedConformanceTests(codeDir).filter((file) => !existing.has(file));
}

/** Sent back when there are: to the agent writing the code, or to the one writing the tests. */
export function misplacedTestsPrompt(files: string[], codeDir: string, testsDir?: string): string {
  return formatPrompt("regenerate/test-kinds-misplaced", {
    codeDir,
    files: files.map((file) => `- ${file}`).join("\n"),
    toTestsDir: testsDir !== undefined,
    testsDir: testsDir ?? "",
  });
}
