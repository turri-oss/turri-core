// conformance tests of project:model-choices
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario retain-version of project:model-choices
void test("retain-version: keeps version colon in identifier when inheriting thinking level", async () => {
  const { formatModelChoice, inheritModel, modelOnly, parseModelChoice } = await loadProject();

  const idOnly = modelOnly("p/m:0:low");
  assert.deepStrictEqual(idOnly, { model: "p/m:0" });

  const inherited = inheritModel(parseModelChoice(":high"), idOnly);
  assert.strictEqual(formatModelChoice(inherited), "p/m:0:high");
});

// conformance scenario fill-missing-thinking of project:model-choices
void test("fill-missing-thinking: inherits missing thinking without overriding explicit level and extracts bare id", async () => {
  const { formatModelChoice, inheritModel, modelOnly, parseModelChoice } = await loadProject();

  const base = parseModelChoice("p/h:medium");
  const withoutLevel = inheritModel(parseModelChoice("custom/chat"), base);
  assert.strictEqual(formatModelChoice(withoutLevel), "custom/chat:medium");

  const withLevel = inheritModel(parseModelChoice("custom/chat:high"), base);
  assert.strictEqual(formatModelChoice(withLevel), "custom/chat:high");

  assert.deepStrictEqual(modelOnly(formatModelChoice(withoutLevel)), { model: "custom/chat" });
  assert.deepStrictEqual(modelOnly(formatModelChoice(withLevel)), { model: "custom/chat" });
});
