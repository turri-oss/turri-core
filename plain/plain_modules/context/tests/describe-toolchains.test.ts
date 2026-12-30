// conformance tests of prompts:describe-toolchains
import assert from "node:assert/strict";
import test from "node:test";
import { loadPrompts } from "./support/prompts.ts";

// conformance scenario no-commands of prompts:describe-toolchains
void test("no-commands: reports none ready followed immediately by missing language list", async () => {
  const { toolchainsBlock } = await loadPrompts();
  const block = toolchainsBlock(() => false);
  const expectedMissing = "Python (uv), TypeScript (node, npm), Go (go), Rust (cargo), Java (java)";
  const expectedPassage = `It can build none of the standard library's languages now.\nIt lacks, to build: ${expectedMissing}`;

  assert.ok(block.includes(expectedPassage), `expected guidance passage:\n${expectedPassage}\n\nin:\n${block}`);
});
