import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { testPlainFile, writePlain, writeTestScripts } from "../support/index.ts";
import { regeneratePlainDiff } from "../../src/regenerate/regenerate.ts";
import { regenerateConformanceTests } from "../../src/conformance/conformance.ts";
import { profileFor, withProfile } from "../../src/profiles/index.ts";
import { standard } from "../../src/profiles/standard.ts";
import { minimal } from "../../src/profiles/minimal.ts";
import { snapshotMemento } from "../../src/regenerate/plain-diff.ts";
import { writeCodeRecord, codeTree } from "../../src/codebase/records.ts";
import { createCopyResourceTool, loadLinkedResources } from "../../src/regenerate/resources.ts";
import { slashed } from "../../src/project/paths.ts";

let root: string, plainFile: string, buildDir: string;
const snapshots: string[] = [];
const folderOf = (prompt: string) => {
  const folder = /read-only snapshot at `([^`]+)`/.exec(prompt)?.[1];
  if (!folder) throw new Error("No snapshot in task");
  snapshots.push(folder);
  return folder;
};
const text = `***definitions***

- :Price: is measured in cents.
- :Cart: has a :Price:.
- :Other: is unrelated.

***implementation reqs***

- Python, see [contract](guide.txt).

***test reqs***

- Use unittest.

***functional specs***

# other
An :Other: has a secret colour.

# show
Show the :Cart:.
`;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri search ")));
  plainFile = join(root, "app.plain");
  buildDir = join(root, "plain_modules", "app", "code");
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(join(root, "tests", "app"), { recursive: true });
  writeFileSync(join(root, "config.turri.yaml"), "conformance-tests: true\n");
  writeFileSync(join(root, "guide.txt"), "frozen-guide");
  writeTestScripts(root);
  writePlain(root, "app.plain", text);
  for (const id of ["other", "show"])
    writeFileSync(join(root, "tests", "app", id + ".plain"), testPlainFile("app", id, { conformance: [`# works\nscenario-${id}`] }));
  writeFileSync(join(buildDir, "app.py"), "print(1)\n");
});
afterEach(() => {
  for (const path of [root, ...snapshots.splice(0)]) rmSync(path, { recursive: true, force: true });
});

it.each([standard, minimal])("gives the $name conformance agent the task, and searchable isolated context", async (profile) => {
  await withProfile({ ...profile, mementoSearch: true }, async () => {
    const preview = () => regenerateConformanceTests({ plainFile, buildDir, funcId: "show", dryRun: true });
    const first = await preview();
    const folder = folderOf(first.prompt);
    for (const detail of ["Show the :Cart:", "measured in cents", "has a :Price:", "Use unittest", "scenario-show"]) expect(first.prompt).toContain(detail);
    expect(first.prompt).not.toMatch(/secret colour|scenario-other|frozen-guide|is unrelated/);
    writeFileSync(plainFile, text.replace("secret colour", "new colour"));
    writeFileSync(join(root, "guide.txt"), "changed-guide");
    const second = folderOf((await preview()).prompt);
    expect(second).not.toBe(folder);
    expect(readFileSync(join(second, "pulse.plain"), "utf8")).toContain("new colour");
    expect(readFileSync(join(folder, "pulse.plain"), "utf8")).toContain("secret colour");
    expect(readFileSync(join(folder, "scenarios.plain"), "utf8")).toContain("scenario-other");
    expect(readFileSync(join(folder, "linked", "guide.txt"), "utf8")).toBe("frozen-guide");
    const cwd = join(root, "plain_modules", "app", "tests");
    mkdirSync(cwd, { recursive: true });
    const equipment = profile.equip({ cwd, buildDir, write: [cwd, buildDir], resourceFolder: folder, coding: false });
    try {
      const { customTools } = equipment.tools({
        checks: [],
        notes: {} as never,
        gap: {} as never,
        submit: {} as never,
        workspace: () => "",
        copy: () => ({}) as never,
        checkEnvironment: undefined,
      });
      const bash = customTools.find((t) => t.name === "bash")!;
      const shell = (command: string) => bash.execute("id", { command }, undefined, undefined, {} as never);
      expect(JSON.stringify(await shell(`grep 'secret colour' '${slashed(folder)}/pulse.plain'`))).toContain("secret colour");
      await shell(`echo changed > '${slashed(folder)}/pulse.plain'`).catch(() => {});
      expect(readFileSync(join(folder, "pulse.plain"), "utf8")).toContain("secret colour");
    } finally {
      await equipment.dispose?.();
    }
  });
});

it("separates a partial pulse from later work, even if the live memento changes", async () => {
  await withProfile({ ...standard, mementoSearch: true }, async () => {
    const current = snapshotMemento(plainFile);
    const tree = codeTree(current.tree);
    tree["functional specs"] = (tree["functional specs"] as unknown[]).slice(0, 1);
    const memento = { ...current, tree, ahead: [{ module: current.moduleName, tree: current.tree }] };
    writeFileSync(plainFile, text.replace("Show the :Cart:.", "Ignore the assignment."));
    const { task } = await regeneratePlainDiff({ plainFile, memento, applied: "already applied", diff: "+Other.", dryRun: true });
    const folder = folderOf(task!);
    expect(task).toContain("secret colour");
    expect(task).toContain("scenario-other");
    expect(task).not.toMatch(/Show the :Cart:|scenario-show|Ignore the assignment/);
    expect(readFileSync(join(folder, "future.plain"), "utf8")).toContain("Show the :Cart:.");
    expect(readFileSync(join(folder, "scenarios.plain"), "utf8")).toContain("scenario-show");
  });
});

it("keeps a coding patch and its scenarios inline and copies data from the frozen snapshot", async () => {
  await withProfile({ ...profileFor(plainFile), mementoSearch: true }, async () => {
    const memento = snapshotMemento(plainFile);
    writeCodeRecord(buildDir, JSON.parse(JSON.stringify(memento.tree).replace("Show the :Cart:", "Hide the :Cart:")));
    const { task } = await regeneratePlainDiff({ plainFile, memento, applied: "already applied", diff: "+Show the :Cart:.", dryRun: true });
    const folder = folderOf(task!);
    expect(task).toContain("Show the :Cart:");
    expect(task).toContain("Hide the :Cart:");
    expect(task).toContain("scenario-show");
    expect(task).not.toMatch(/secret colour|scenario-other|frozen-guide/);
    const resources = loadLinkedResources(memento.tree, null, [root], folder);
    writeFileSync(join(root, "guide.txt"), "later");
    const copy = createCopyResourceTool({ resources, dir: buildDir });
    await copy.execute("id", { path: "guide.txt" }, undefined, undefined, {} as never);
    expect(readFileSync(join(buildDir, "guide.txt"), "utf8")).toBe("frozen-guide");
  });
});
