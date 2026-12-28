import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { adoptLegacyConfig, CONFIG_FILE, moduleConfigFileIn, moduleConfigsOf } from "./config-files.ts";
import { CONFIG_KEYS } from "./config-schema.ts";
import { configForPlainFile, readProjectConfig } from "./config.ts";
import { readConfigFile } from "./config-read.ts";
import { configModuleFor } from "./config-module.ts";
import { withSetting, writeSetting } from "./config-edit.ts";
import { formatPrompt } from "../prompts/index.ts";

/**
 * Whether a project's functional specs are conformance tested: `conformance-tests:` in its config, a module's own file's
 * over the project's, false when unset. Conformance testing is a validation step that makes each change take about twice as long,
 * so it is off until the person turns it on - with /conform, or the setting - and they keep it off to iterate fast. Off,
 * nothing of conformance testing runs - no conformance pulse, no conformance testing script, the
 * chat's conform refused; the test plain files there are kept, and not tested. The chat never turns them on: it says why
 * it wants them, and the person decides.
 */

/** Why the chat's conform, or a skill that writes the conformance testing script, is refused while they are off. */
export const CONFORMANCE_OFF_REFUSAL =
  "Conformance tests are off for this project (conformance-tests: false, or unset), and turning them on is the person's " +
  "decision: they make each change take about twice as long, and the person keeps them off to iterate fast. Tell the " +
  "person, in a line or two, why you want conformance tests here; they decide, and turn them on with /conform - which " +
  "also starts them - or /settings conformance-tests true. Nothing was started.";

/** Whether a module's functional specs are conformance tested: its own file's `conformance-tests:` over the project's. */
export function conformanceTestsOn(plainFile: string): boolean {
  try {
    return configForPlainFile(resolve(plainFile)).conformanceTests === true;
  } catch {
    return false;
  }
}

/** Whether the project conformance tests anything: its own config, or a module's own file - for the chat's tools, which are the project's. */
export function conformanceTestsOnIn(project: string): boolean {
  try {
    return (
      readProjectConfig(project).conformanceTests === true ||
      moduleConfigsOf(project).some((module) => readProjectConfig(project, module).conformanceTests === true)
    );
  } catch {
    return false;
  }
}

/**
 * Turn conformance testing on: `conformance-tests: true` written where the module's value comes from - its config
 * file, its own or one of a module it requires, when that names the key, else config.turri.yaml - and in effect at once.
 * Says which file.
 */
export function turnOnConformanceTests(project: string, plainFile?: string): string {
  const module = plainFile !== undefined ? configModuleFor(resolve(plainFile)) : undefined;
  if (module !== undefined) {
    const file = join(project, moduleConfigFileIn(project, module));
    if (existsSync(file) && readConfigFile(file).conformanceTests !== undefined) {
      adoptLegacyConfig(project);
      const own = join(project, moduleConfigFileIn(project, module));
      writeFileSync(own, withSetting(readFileSync(own, "utf8"), CONFIG_KEYS.conformanceTests, true));
      return moduleConfigFileIn(project, module);
    }
  }
  writeSetting(project, CONFIG_KEYS.conformanceTests, true);
  return CONFIG_FILE;
}

/**
 * What the chat is told of conformance testing, every turn: what it is, whether it is on here, and - off - how it is
 * turned on, and that it may offer it.
 */
export function conformanceBlock(on: boolean, agentTesting = false): string {
  return formatPrompt("chat/conformance-switch", { on, agentTesting });
}
