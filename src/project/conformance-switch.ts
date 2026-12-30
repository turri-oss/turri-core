// Conformance testing opt-in queries, enabling and chat guidance.
// func-id: switch-conformance
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatPrompt } from "../prompts/index.ts";
import { withSetting, writeSetting } from "./config-edit.ts";
import { adoptLegacyConfig, CONFIG_FILE, moduleConfigFileIn, moduleConfigsOf } from "./config-files.ts";
import { configModuleFor } from "./config-module.ts";
import { readConfigFile } from "./config-read.ts";
import { configForPlainFile, readProjectConfig } from "./config.ts";
import { projectDirOf } from "./paths.ts";

/** Why the chat's conform, or a skill that writes the conformance testing script, is refused while they are off. */
export const CONFORMANCE_OFF_REFUSAL =
  "Conformance tests are off for this project (conformance-tests: false, or unset), and turning them on is the person's " +
  "decision: they make each change take about twice as long, and the person keeps them off to iterate fast. Tell the " +
  "person, in a line or two, why you want conformance tests here; they decide, and turn them on with /conform - which " +
  "also starts them - or /settings conformance-tests true. Nothing was started.";

/** Whether a module's functional specs are conformance tested: its own file's `conformance-tests:` over the project's. */
export function conformanceTestsOn(plainFile: string): boolean {
  try {
    return configForPlainFile(plainFile).conformanceTests === true;
  } catch {
    return false;
  }
}

/** Whether the project conformance tests anything: its own config, or a module's own file - for the chat's tools, which are the project's. */
export function conformanceTestsOnIn(project: string): boolean {
  try {
    if (readProjectConfig(project).conformanceTests === true) return true;
    for (const mod of moduleConfigsOf(project)) {
      if (readProjectConfig(project, mod).conformanceTests === true) return true;
    }
    return false;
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
  if (plainFile) {
    const root = projectDirOf(plainFile);
    let mod: string | undefined;
    try {
      mod = configModuleFor(plainFile);
    } catch {
      mod = undefined;
    }
    if (mod) {
      const modFile = join(root, moduleConfigFileIn(root, mod));
      if (existsSync(modFile) && readConfigFile(modFile).conformanceTests !== undefined) {
        adoptLegacyConfig(root);
        const currentName = moduleConfigFileIn(root, mod);
        const target = join(root, currentName);
        const content = readFileSync(target, "utf8");
        writeFileSync(target, withSetting(content, "conformance-tests", true), "utf8");
        return currentName;
      }
    }
  }
  writeSetting(project, "conformance-tests", true);
  return CONFIG_FILE;
}

/**
 * What the chat is told of conformance testing, every turn: what it is, whether it is on here, and - off - how it is
 * turned on, and that it may offer it.
 */
export function conformanceBlock(on: boolean, agentTesting = false): string {
  return formatPrompt("chat/conformance-switch", { on, agentTesting });
}
