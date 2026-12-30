// conformance tests of project:render-agent-guidance
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario guidance-block of project:render-agent-guidance
void test("guidance-block: returns empty text for no guidance and wraps AGENTS.md content in path-labelled element", async () => {
  const { projectAgentsBlock } = await loadProject();

  assert.strictEqual(projectAgentsBlock([]), "");
  assert.strictEqual(projectAgentsBlock([], { code: true }), "");

  const rendered = projectAgentsBlock([{ path: "AGENTS.md", content: "Use tabs" }], { code: true });
  assert.ok(rendered.includes('<agents-md path="AGENTS.md">'), `Expected path-labelled agents-md tag in:\n${rendered}`);
  assert.ok(rendered.includes("Use tabs"), `Expected guidance text in:\n${rendered}`);
  assert.ok(rendered.includes("</agents-md>"), `Expected closing agents-md tag in:\n${rendered}`);
});
