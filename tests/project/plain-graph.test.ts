import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { plainGraph } from "../../src/project/plain-graph.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-graph-"));
  mkdirSync(join(root, "template"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("visits project and template files before following imports breadth first, linking shared imports in discovery order", () => {
  mkdirSync(join(root, "lib"));
  writeFileSync(join(root, "z.plain"), "---\nimports: lib/common\n---\n");
  writeFileSync(join(root, "b.plain"), "---\nimports: [lib/right, lib/left]\n---\n");
  writeFileSync(join(root, "template", "a.plain"), "---\nimports: lib/common\n---\n");
  for (const name of ["right", "left"]) writeFileSync(join(root, "lib", `${name}.plain`), "---\nimports: lib/deep\n---\n");
  for (const name of ["common", "deep"]) writeFileSync(join(root, "lib", `${name}.plain`), "***definitions***\n\n- :Leaf: is a leaf.\n");

  const { modules } = plainGraph(root);
  expect(modules.map((node) => node.module)).toEqual(["b", "z", "a", "lib/right", "lib/left", "lib/common", "lib/deep"]);
  expect(modules.at(-1)?.importedBy).toEqual(["right", "left"].map((name) => ({ name: `lib/${name}`, file: join(root, "lib", `${name}.plain`) })));
});

it("keeps both definitions but links repeated mentions once per item to the first visible one even after an import fails", () => {
  for (const name of ["a", "z"]) writeFileSync(join(root, "template", `${name}.plain`), "***definitions***\n\n- :Coin: is currency.\n");
  const app = join(root, "app.plain");
  writeFileSync(
    app,
    "---\nimports: [missing, z, a]\n---\n\n***functional specs***\n\n# save\nSave :Coin: after :Coin:.\n\n# spend\nSpend :Coin: on :Unknown:.\n",
  );
  const { modules, items, concepts } = plainGraph(root);
  expect(modules[0]?.error).toContain("missing");
  const first = `${join(root, "template", "z.plain")}:3`;
  expect(items[1]?.uses).toEqual([
    { concept: ":Coin:", definition: first },
    { concept: ":Unknown:", definition: null },
  ]);
  expect(concepts.filter((node) => node.concept === ":Coin:").map(({ definition, usedBy }) => [definition, usedBy])).toEqual([
    [first, [`${app}:7`, `${app}:10`]],
    [`${join(root, "template", "a.plain")}:3`, []],
  ]);
});
