// conformance tests of prompts:supply-rules
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadPrompts } from "./support/prompts.ts";

// conformance scenario old-exclusion of prompts:supply-rules
void test("old-exclusion: excluding concise-specs.md skips concise-memento.md and trims bodies", async () => {
  const { loadRules, ruleFiles } = await loadPrompts();
  await withTempDir("prompts-old-exclusion-", (dir) => {
    writeFixture(dir, "z.md", " z \n");
    writeFixture(dir, "a.md", " a \n");
    writeFixture(dir, "concise-memento.md", " concise-memento \n");

    const loaded = loadRules(dir, ["concise-specs.md"]);
    assert.deepStrictEqual(loaded, [
      { name: "a", content: "a" },
      { name: "z", content: "z" },
    ]);

    const files = ruleFiles(dir, ["concise-specs.md"]);
    assert.deepStrictEqual(files, ["a.md", "z.md"]);
  });
});

// conformance scenario matching-selection of prompts:supply-rules
void test("matching-selection: legacy and current exclusions with or without .md select the same sorted rules", async () => {
  const { loadRules, ruleFiles } = await loadPrompts();
  await withTempDir("prompts-matching-selection-", (dir) => {
    writeFixture(dir, "z.md", "z");
    writeFixture(dir, "a.md", "a");
    writeFixture(dir, "B.md", "B");
    writeFixture(dir, "concise-memento-examples.md", "concise-memento-examples");
    writeFixture(dir, "skip.md", "skip");
    writeFixture(dir, "ignore.MD", "ignore");
    writeFixture(dir, "sub/nested.md", "nested");

    const firstExclusions = ["concise-specs-examples", "skip.md"];
    const secondExclusions = ["concise-memento-examples.md", "skip"];

    assert.deepStrictEqual(ruleFiles(dir, firstExclusions), ["B.md", "a.md", "z.md"]);
    assert.deepStrictEqual(ruleFiles(dir, secondExclusions), ["B.md", "a.md", "z.md"]);

    const expectedRules = [
      { name: "B", content: "B" },
      { name: "a", content: "a" },
      { name: "z", content: "z" },
    ];
    assert.deepStrictEqual(loadRules(dir, firstExclusions), expectedRules);
    assert.deepStrictEqual(loadRules(dir, secondExclusions), expectedRules);
  });
});

// conformance scenario listing-without-bodies of prompts:supply-rules
void test("listing-without-bodies: ruleFiles lists direct .md entries without reading bodies", async () => {
  const { ruleFiles } = await loadPrompts();
  await withTempDir("prompts-listing-without-bodies-", (dir) => {
    writeFixture(dir, "stdlib.md", "stdlib");
    mkdirSync(path.join(dir, "notes.md"), { recursive: true });

    assert.deepStrictEqual(ruleFiles(dir), ["notes.md", "stdlib.md"]);
  });
});

// acceptance scenario missing-folder of prompts:supply-rules
void test("missing-folder: nonexistent rules folder returns empty lists", async () => {
  const { loadRules, ruleFiles } = await loadPrompts();
  await withTempDir("prompts-missing-folder-", (dir) => {
    const missingDir = path.join(dir, "rules");
    assert.deepStrictEqual(ruleFiles(missingDir), []);
    assert.deepStrictEqual(loadRules(missingDir), []);
  });
});
