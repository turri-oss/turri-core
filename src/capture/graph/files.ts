import { writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { withConfigModule } from "../../config.ts";
import { writeSetting } from "../../config-edit.ts";
import { checkModule } from "../../module-check.ts";
import type { CheckResult } from "../../plain/check.ts";
import { findTestScripts, testingScriptSkill, type ScriptKind } from "../../regenerate/test-scripts.ts";
import { slashed } from "../../regenerate/paths.ts";
import { watched } from "../agents.ts";
import { assemble, writeCapture } from "../assemble.ts";
import type { CaptureResult } from "../capture.ts";
import { findingLine } from "../progress.ts";
import { renderReport, summaryOf } from "../report.ts";
import { reuseRunner } from "../runners.ts";
import { writeTestingScript, type ScriptWriter } from "../scripts.ts";
import { reportFile, saveState, type CaptureState, type Part, type ScriptOutcome } from "../state.ts";
import { modelAt, type FlowContext } from "./context.ts";

/**
 * Step 12 of the graph capture (docs/capture.md, "12. Files"): the one place `.plain` files are written - by code, in
 * one process, once - then each part's testing scripts, a reused runner where one fits and turri's skill otherwise, the
 * parser's check of every module, and the report.
 */

const SCRIPT_KINDS: ScriptKind[] = ["unit", "conformance"];

export async function filesStep(context: FlowContext, state: CaptureState, options: { writeScript?: ScriptWriter; first?: string; extraReport?: string }): Promise<CaptureResult> {
  const assembly = assemble(state);
  if (assembly.modules.length === 0) throw new Error("Nothing could be captured: no feature of the codebase was written.");
  writeCapture(context.plainDir, context.map, state, assembly);
  state.written = true;
  await scripts(context, state, options.writeScript);
  const checks: CheckResult[] = assembly.modules.map((module) => checkModule(join(context.plainDir, `${module.name}.plain`)));
  state.finished = new Date().toISOString();
  const rendered = renderReport({ root: context.root, plainDir: context.plainDir, map: context.map, state, assembly, checks });
  // What the steward changed goes first: a checker can be wrong too.
  const report = options.first !== undefined ? rendered.replace("\n## What was written", `\n${options.first}\n## What was written`) : rendered;
  writeFileSync(reportFile(context.plainDir), report + (options.extraReport !== undefined ? `\n${options.extraReport}` : ""));
  saveState(context.plainDir, state);
  const specs = assembly.modules.reduce((sum, module) => sum + module.features.reduce((inner, feature) => inner + feature.specs.length, 0), 0);
  return {
    plainDir: context.plainDir,
    reportFile: reportFile(context.plainDir),
    summary: summaryOf({ plainDir: context.plainDir, map: context.map, assembly, state, checks }),
    modules: assembly.modules.map((module) => module.name),
    specs,
    uncaptured: Object.values(state.features).filter((feature) => feature.failed !== undefined).length,
    failing: checks.filter((check) => !check.ok).length,
  };
}

/** Each part's testing scripts, all at once: a matching stock runner reused, turri's skill otherwise. */
async function scripts(context: FlowContext, state: CaptureState, writeScript: ScriptWriter | undefined): Promise<void> {
  const assembly = assemble(state);
  const parts = state.survey?.parts ?? [];
  const asked = parts.flatMap((part) => {
    const first = assembly.modules.find((module) => module.part === part.name);
    if (first === undefined) return [];
    return SCRIPT_KINDS.map((kind) => ({ key: `${part.name}:${kind}`, part, module: first.name, ...(parts.length > 1 ? { configModule: first.name } : {}), kind }));
  });
  const outcomes = await Promise.all(asked.map(async (item) => [item.key, await script(context, item, writeScript)] as const));
  state.scripts = Object.fromEntries(outcomes);
  for (const [key, outcome] of outcomes) {
    const kind = key.slice(key.lastIndexOf(":") + 1) as ScriptKind;
    const { what } = testingScriptSkill(kind);
    context.tracker.said("written" in outcome ? `the ${what} of ${key.slice(0, key.lastIndexOf(":"))}: ${outcome.written}${outcome.finding ? ` - ${outcome.finding}` : ""}` : `no ${what} for ${key.slice(0, key.lastIndexOf(":"))}: ${outcome.failed}`);
  }
}

async function script(context: FlowContext, item: { part: Part; module: string; configModule?: string; kind: ScriptKind }, writeScript: ScriptWriter | undefined): Promise<ScriptOutcome> {
  const { plainDir, root, signal } = context;
  const model = modelAt(context, "capture", "medium");
  let finding: string | void;
  try {
    if (writeScript === undefined) {
      const reused = reuseRunner(plainDir, context.map, item.part, item.kind, item.configModule);
      if (reused) return reused;
    }
    const what = testingScriptSkill(item.kind).what;
    finding = await watched(context.tracker.agent(`${what} ${item.part.name}`, `Write the ${what} for ${item.module}.`), signal, () =>
      (writeScript ?? writeTestingScript)({
        plainDir,
        root,
        module: item.module,
        ...(item.configModule !== undefined ? { configModule: item.configModule } : {}),
        part: item.part,
        kind: item.kind,
        ...(model !== undefined ? { model } : {}),
        ...(signal !== undefined ? { signal } : {}),
      }),
    );
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
  const found = withConfigModule(item.configModule, () => findTestScripts(plainDir, join(plainDir, `${item.module}.plain`)))[item.kind];
  if (found === undefined) return { failed: "its skill ended with no script written" };
  const written = slashed(relative(plainDir, found));
  if (item.configModule === undefined) writeSetting(plainDir, item.kind === "unit" ? "unittests-script" : "conformance-tests-script", written);
  return { written, ...(finding ? { finding: findingLine(finding) } : {}) };
}
