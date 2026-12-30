// conformance tests of project:collect-agent-guidance
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario override-and-copy of project:collect-agent-guidance
void test("override-and-copy: prefers AGENTS.override.md and deduplicates trimmed content across project, capture and seed", async () => {
  const { modulesRoot, projectAgentsFiles } = await loadProject();
  await withTempDir("project-collect-guidance-", (dir) => {
    const project = path.join(dir, "proj");
    const capture = path.join(dir, "capture");
    const seed = path.join(project, "seed");

    writeFixture(project, "config.turri.yaml", "capture-from: ../capture\nbase-folder: seed\n");
    writeFixture(project, "AGENTS.md", "default\n");
    writeFixture(project, "AGENTS.override.md", "local\n");
    writeFixture(capture, "AGENTS.md", "source\n");
    writeFixture(seed, "AGENTS.md", " source \n");
    const modRoot = modulesRoot(project);
    mkdirSync(modRoot, { recursive: true });

    const collected = projectAgentsFiles(modRoot);
    assert.deepStrictEqual(
      collected.map((entry) => entry.content),
      ["local", "source"],
    );
  });
});
