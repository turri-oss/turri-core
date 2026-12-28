import { expect, it } from "vitest";
import { chainTree, conformanceTarget, notBuilt } from "../../src/codebase/records.ts";
import { casesOf, codeWork, conformanceWork, stillWanted } from "../../src/plan/drift.ts";
import { applyChanges, parseTree, sameMemento, serializeTree } from "../../src/plan/plain-steps.ts";
import { checkDraft } from "../../src/plan/chunk-draft.ts";
import { changeDiff } from "../../src/plan/change-view.ts";

const old = ":X: does a thing.\n\n- detail";
const now = ":X: does a thing.\n- detail";
const spec = (markdown: string, id = "do-thing") => ({ id, markdown, module: "system", linked_resources: [] });
const tree = (markdown: string) => ({ "base functional specs": [spec(markdown)] });
const record = tree(old);
const current = tree(now);

it("does not patch an inherited functional spec when the parser stops inserting a blank line before bullets", () => {
  expect(codeWork(record, current)).toEqual([]);
  expect(sameMemento(record, current)).toBe(true);
  expect(notBuilt(record, current, [{ module: "system", funcId: "do-thing" }])).toEqual([]);
});

it("matches the code and tests records without hiding a changed scenario", () => {
  const tested = (markdown: string, text = "It works.") => ({
    "base functional specs": [{ ...spec(markdown), acceptance_tests: [{ id: "works", text }] }],
    "test reqs": [{ markdown }],
  });
  expect(conformanceTarget(record, null, tested(now))).toEqual(tested(now));
  expect(conformanceWork(tested(old), record, tested(now))).toEqual([]);
  const work = conformanceWork(tested(old), record, tested(now, "It fails."));
  expect(work).toHaveLength(1);
  expect(work[0]?.section).toBe("base functional specs");
  const diff = changeDiff(work, "app.plain", { module: "app", pathOf: () => "tests/system/do-thing.plain" });
  expect(diff).toContain("It fails.");
  expect(diff).not.toContain(":X: does a thing.");
});

it("deduplicates shared definitions and reqs and ignores only the rendering in a mixed plan", () => {
  const shared = (markdown: string) => ({ definitions: [{ markdown }], "implementation reqs": [{ markdown }] });
  const chain = chainTree([
    { module: "system", tree: shared(old) },
    { module: "app", tree: shared(now) },
  ]);
  expect(chain.definitions).toEqual([{ module: "system", markdown: old }]);
  expect(chain["implementation reqs"]).toEqual(chain.definitions);
  const base = { ...shared(old), ...record };
  const target = { ...shared(now), ...tree(":X: does another thing.\n\n- new detail  ") };
  const work = codeWork(base, target);
  expect(work).toHaveLength(1);
  expect(casesOf(base, work).patch).toMatchObject([{ module: "system", funcId: "do-thing" }]);
  expect(checkDraft({ base, current: target, plainFile: "app.plain", plainSourceText: "" }, [{ title: "Patch", reason: "Changed", changes: ["c1"] }])).toEqual(
    [],
  );
  expect(parseTree(applyChanges(serializeTree(base), work))).toEqual({ ...target, ...shared(old) });
});

it("still adds and deletes by func-id and honours an explicit regeneration", () => {
  const renamed = { "base functional specs": [spec(now, "do-more")] };
  const cases = casesOf(record, codeWork(record, renamed));
  expect(cases.add).toMatchObject([{ funcId: "do-more" }]);
  expect(cases.delete).toMatchObject([{ funcId: "do-thing" }]);
  const marked = { "base functional specs": [{ ...spec(old), regenerate_again: true }] };
  expect(casesOf(marked, codeWork(marked, current)).again).toMatchObject([{ funcId: "do-thing" }]);
});

it("keeps a running patch wanted through a formatting change but not a different edit", () => {
  const base = tree(":X: did something else.");
  const running = codeWork(base, record);
  expect(stillWanted(running, codeWork(base, current))).toBe(true);
  expect(stillWanted(running, codeWork(base, tree(`${now} changed`)))).toBe(false);
});

it("keeps a changed resource digest as work even when only the rendering of the body differs", () => {
  const linked = (markdown: string, digest: string) => ({
    "functional specs": [{ id: "do-thing", markdown, linked_resources: [{ target: "detail.md", digest }] }],
  });
  const base = linked(old, "first");
  expect(codeWork(base, linked(now, "first"))).toEqual([]);
  expect(casesOf(base, codeWork(base, linked(now, "second"))).patch).toHaveLength(1);
});

it("ignores extra blank lines between paragraphs and trailing spaces without joining paragraphs", () => {
  const before = tree("One.  \r\n \r\n\r\nTwo.\t\n");
  expect(codeWork(before, tree("One.\n\nTwo."))).toEqual([]);
  expect(codeWork(before, tree("One.\nTwo."))).toHaveLength(1);
});

it.each([
  ["```ts\na\n\nb\n```", "```ts\na\nb\n```"],
  ["~~~~\na  \n~~~\n\nb\n~~~~", "~~~~\na\n~~~\n\nb\n~~~~"],
  ["- parent\n  - child", "- parent\n- child"],
  ["  - first", "- first"],
  ["- parent\n  ```\n  a\n\n  b\n  ```", "- parent\n  ```\n  a\n  b\n  ```"],
])("patches meaningful whitespace in %s", (before, after) => {
  const base = tree(before);
  expect(casesOf(base, codeWork(base, tree(after))).patch).toHaveLength(1);
});
