import { writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Test plain files for a test project. A functional spec with no scenarios has none - a missing one is valid, and an
 * empty one is a syntax error - so only a functional spec given scenarios is given one.
 */

/** A test plain file's text: its binding, and each section that has scenarios, with them - a section with none is left out. */
export function testPlainFile(module: string, funcId: string, scenarios: { conformance?: string[]; acceptance?: string[] } = {}): string {
  function section(title: string, items: string[] | undefined) {
    if (!items?.length) return "";
    return `\n***${title}***\n\n${items.map((item) => `${item.trim()}\n`).join("\n")}`;
  }
  return `---\nmodule: ${module}\nfunc_id: ${funcId}\n---\n${section("conformance tests", scenarios.conformance)}${section("acceptance tests", scenarios.acceptance)}`;
}

/** Write a module. Its functional specs need no test plain files: one with no scenarios has none. */
export function writePlain(projectDir: string, name: string, text: string): void {
  writeFileSync(join(projectDir, name), text);
}
