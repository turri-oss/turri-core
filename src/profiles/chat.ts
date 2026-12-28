import { join } from "node:path";
import { DEFAULT_TEST_DIR, slashed, type ProjectConfig } from "../project/index.ts";
import { formatPrompt, ruleFiles } from "../prompts/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";

/** Only the person's ordinary chat uses this brief. The enabled rules stay available through the chat's file tools. */
export function minimalChatBrief(config: ProjectConfig, conformance: boolean, surface = ""): string {
  const rulesDir = join(PACKAGE_ROOT, "genome", "rules");
  const files = ruleFiles(rulesDir, config.rulesOff);
  return formatPrompt("chat/minimal", {
    agentTesting: config.experimental?.agentTesting === true,
    hasModule: !!config.module,
    module: config.module ?? "",
    inPlace: !!config.buildInto,
    buildInto: config.buildInto ?? "",
    capturingFrom: !!config.captureFrom && !config.buildInto,
    captureFrom: config.captureFrom ?? "",
    conformance,
    testDir: config.testDir ?? DEFAULT_TEST_DIR,
    hasRules: files.length > 0,
    rulesDir: slashed(rulesDir),
    files: files.join(", "),
    stdlib: files.includes("stdlib.md"),
    stdlibDir: slashed(join(PACKAGE_ROOT, "stdlib")),
    hosted: surface.trim() !== "",
    surface: surface.trim(),
  });
}
