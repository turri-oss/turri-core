import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectConfigBlock, machineBlock } from "../../src/chat/extension.ts";
import { onThisMachine } from "../../src/system/process.ts";

const onPath = (command: string) => onThisMachine(command) !== undefined;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-config-prompt-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("what the chat's agent is told about the project's config.yaml", () => {
  it("says what the file sets, and that conformance tests are written for the functional specs with scenarios", () => {
    mkdirSync(join(root, "test_scripts"));
    writeFileSync(join(root, "test_scripts", "run_unittests.sh"), "#!/bin/bash\n");
    writeFileSync(
      join(root, "config.yaml"),
      "unittests-script: test_scripts/run_unittests.sh\ncoding-model: amazon-bedrock/eu.anthropic.claude-sonnet-5\nharness-model: google/gemini-3.1-pro\nmodule: orders.plain\n",
    );
    const block = projectConfigBlock(root);
    expect(block).toContain("conformance tests: written for every functional spec with scenarios");
    expect(block).not.toContain("conformance-tests:");
    expect(block).toContain("module: orders.plain - the module to build when the user does not name one");
    expect(block).toContain("coding-model: amazon-bedrock/eu.anthropic.claude-sonnet-5");
    expect(block).toContain("unit testing script: test_scripts/run_unittests.sh");
    expect(block).toContain("conformance testing script: none found");
  });

  it("shows each module's own file over the project's - its scripts and models - and the modules built on it", async () => {
    mkdirSync(join(root, "test_scripts"));
    for (const script of ["run_unittests_python.sh", "run_unittests_typescript.sh"]) writeFileSync(join(root, "test_scripts", script), "#!/bin/bash\n");
    writeFileSync(join(root, "config.turri.yaml"), "harness-model: google/gemini-3.1-pro\ncoding-model: google/gemini-3.1-flash\n");
    writeFileSync(join(root, "config.turri.backend.yaml"), "unittests-script: test_scripts/run_unittests_python.sh\n");
    writeFileSync(
      join(root, "config.turri.frontend.yaml"),
      "unittests-script: test_scripts/run_unittests_typescript.sh\ncoding-model: amazon-bedrock/eu.anthropic.claude-sonnet-5\n",
    );
    const block = projectConfigBlock(root);
    expect(block).toContain("unit testing script: none for the whole project - each module's file below names its own");
    expect(block).toContain(
      "config.turri.backend.yaml, over config.turri.yaml, for backend.plain and every module built on it that has no file of its own - what it sets itself, and the testing scripts it builds with; the rest is config.turri.yaml's:",
    );
    expect(block).toContain("Change a setting with the settings tool");
    const backend = block.slice(block.indexOf("config.turri.backend.yaml, over config.turri.yaml"), block.indexOf("config.turri.frontend.yaml, over"));
    expect(backend).toContain("unit testing script: test_scripts/run_unittests_python.sh");
    // What it inherits is not said again under it: it would read as its own.
    expect(backend).not.toContain("coding-model");
    expect(backend).not.toContain("review:");
    expect(backend).not.toContain("harness-model");
    const frontend = block.slice(block.indexOf("config.turri.frontend.yaml, over"));
    expect(frontend).toContain("unit testing script: test_scripts/run_unittests_typescript.sh");
    expect(frontend).toContain("coding-model: amazon-bedrock/eu.anthropic.claude-sonnet-5");
  });

  it("lists the root before visible child projects and gives script paths from the chat's folder", () => {
    writeFileSync(join(root, "config.turri.yaml"), "build-into: ..\ncapture-from: hidden-source\n");
    for (const folder of [".hidden", "node_modules", "plain_modules", join("app", "nested")]) {
      mkdirSync(join(root, folder), { recursive: true });
      writeFileSync(join(root, folder, "config.yaml"), "module: ignored.plain\n");
    }
    const app = join(root, "app");
    writeFileSync(join(app, "config.yaml"), "module: orders.plain\ncapture-from: ../source\n");
    writeFileSync(join(app, "config.orders.yaml"), "prepare-environment-script: prepare.sh\nconformance-tests-script: check.sh\n");
    for (const file of ["prepare.sh", "check.sh"]) writeFileSync(join(app, file), "#!/bin/bash\n");

    const block = projectConfigBlock(root);
    expect(block).not.toMatch(/ignored\.plain|hidden-source/);
    expect(block).toMatch(
      /config\.turri\.yaml, for the modules here:[\s\S]*- build-into: \.\.[\s\S]*app\/config\.yaml, for the modules in app\/ - built in app\/plain_modules:/,
    );
    expect(block).toContain("module: orders.plain (paths relative to app/)");
    expect(block).toContain("- capture-from: ../source");
    expect(block).toContain("app/config.orders.yaml, over config.yaml, for orders.plain");
    expect(block).toContain("- conformance testing script: app/check.sh\n- prepare script: app/prepare.sh");
  });

  it("shows a module's own model choices and explicit false review alongside effective turn limits in role order", () => {
    writeFileSync(
      join(root, "config.turri.yaml"),
      `harness-model: vendor/chat
review: true
turn-limit: 75
testing-scripts-run-on: copy
models:
  reviewer: { model: vendor/review, turn-limit: 45 }
  default: { turn-limit: 90 }
  planner: { model: vendor/plan, turn-limit: 30 }
`,
    );
    writeFileSync(
      join(root, "config.turri.api.yaml"),
      `review: false
models:
  reviewer: vendor/second
  coding: { model: vendor/code, turn-limit: 0 }
`,
    );
    const [project, api] = projectConfigBlock(root).split("config.turri.api.yaml, over");
    expect(project).toContain("- review: true");
    expect(project).toContain("- models: planner: vendor/plan\n- models: reviewer: vendor/review\n- turn limits: 90s each; planner 30s, reviewer 45s.");
    expect(api).toContain("- review: false");
    expect(api).toContain("- coding-model: vendor/code");
    expect(api).toContain("- models: reviewer: vendor/second\n- turn limits: 90s each; planner 30s, coding 0s, reviewer 45s.");
    expect(api).not.toMatch(/- (models: planner|harness-model|judge-model|testing-scripts-run-on):/);
  });

  it("is nothing without a config.yaml", () => {
    expect(projectConfigBlock(root)).toBe("");
  });
});

describe("what the chat's agent is told about this machine", () => {
  it("says which wall is up, the toolchains each module's implementation reqs need and which this machine lacks, and what its testing scripts lack", async () => {
    writeFileSync(
      join(root, "game.plain"),
      "***implementation reqs***\n\n- :Implementation: is written in Odin.\n\n***functional specs***\n\n# draw-a-square\nDraw a square.\n",
    );
    mkdirSync(join(root, "test_scripts"), { recursive: true });
    writeFileSync(join(root, "test_scripts", "run_unittests_odin.sh"), "#!/bin/bash\nexport ODIN_ROOT=$(/usr/libexec/no_such_odin_home)\nodin test .\n");
    const block = machineBlock(root);
    expect(block).toContain("<this machine>");
    expect(block).toContain("The agents' commands run on this machine, with its toolchains, behind the command check");
    if (!onPath("odin")) expect(block).toMatch(/game: its implementation reqs need Odin \(odin\) - this machine LACKS Odin/);
    expect(block).toContain(
      "test_scripts/run_unittests_odin.sh does not fit this machine: it names `/usr/libexec/no_such_odin_home`, which this machine does not have",
    );
    expect(block).not.toMatch(/VM|vm-image|managing-vms/);
  });

  it("says a toolchain this machine has older than the version the reqs pin", async () => {
    const { stackOnMachine } = await import("../../src/project/project-toolchains.ts");
    writeFileSync(
      join(root, "tidy.plain"),
      "***implementation reqs***\n\n- :Implementation: is written in Go 1.25.\n\n***functional specs***\n\n# plan\nPlan.\n",
    );
    const modules = stackOnMachine(
      root,
      (command) => command === "go",
      () => true,
      (toolchain) => (toolchain === "Go" ? "1.24.3" : undefined),
    );
    expect(machineBlock(root, modules)).toContain(
      "- tidy: its implementation reqs need Go 1.25 (written in go) - this machine has Go 1.24.3, OLDER than 1.25.",
    );
  });
});
