/**
 * Unit tests for concept inspection, context selection, and resource collection
 * (`plain:inspect-concepts`, `plain:select-context`, `plain:inspect-resources`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidFridArgument } from "../../src/plain/errors.ts";
import { linksIn } from "../../src/plain/linked-resources.ts";
import { renderToMarkdown } from "../../src/plain/markdown.ts";
import {
  collectLinkedResources,
  getFirstFrid,
  getFridsRange,
  getNextFrid,
  getPreviousFrid,
  hashText,
  mementoForFunction,
  type CollectedLinkedResource,
  type MarshalledPlainSource,
} from "../../src/plain/memento.ts";
import { conceptsOf, readModule } from "../../src/plain/module-concepts.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { functionalitiesOf } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:inspect-concepts, select-context, inspect-resources", () => {
  it("lists visible concepts with origins and built-ins", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-inspect-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, "shared.plain"), "***definitions***\n\n- :Shared: is shared.\n");
    const viewFile = path.join(dir, "view.plain");
    fs.writeFileSync(viewFile, "---\nimports: shared\n---\n***definitions***\n\n- :Local: is local.\n\n***implementation reqs***\n\n- Req.\n");

    const concepts = conceptsOf(viewFile, [dir]);
    expect(concepts.find((c) => c.concept === ":Shared:")?.module).toBe("shared");
    expect(concepts.find((c) => c.concept === ":Local:")?.module).toBe("view");
    expect(concepts.find((c) => c.concept === ":Implementation:")?.module).toBeNull();
  });

  it("selects functional spec context, ranges, hashes, and collects resources", () => {
    const tree: MarshalledPlainSource = {
      "implementation reqs": [{ markdown: "- Req 1." }],
      "functional specs": [
        {
          id: "a",
          markdown: "One",
          linked_resources: [{ text: "Z", target: "z.txt" }],
          conformance_tests: [],
          acceptance_tests: [],
        },
        {
          id: "b",
          markdown: "Two",
          linked_resources: [{ text: "A", target: "a.txt" }],
          conformance_tests: [],
          acceptance_tests: [],
        },
        {
          id: "c",
          markdown: "Three",
          linked_resources: [{ text: "M", target: "m.txt" }],
          conformance_tests: [],
          acceptance_tests: [],
        },
      ],
    };

    expect(getFirstFrid(tree)).toBe("a");
    expect(getPreviousFrid(tree, "a")).toBeNull();
    expect(getNextFrid(tree, "c")).toBeNull();
    expect(getFridsRange(tree, "a", "b")).toEqual(["a", "b"]);
    expect(() => getFridsRange(tree, "c", "a")).toThrow(InvalidFridArgument);

    const [sections, vars] = mementoForFunction(tree, "b");
    expect(sections["functional specs"]).toEqual(["One", "Two"]);
    expect(vars).toBeNull();
    expect(hashText("abc")).toHaveLength(64);

    const collected: CollectedLinkedResource[] = [];
    const reached = collectLinkedResources(tree, collected, null, false, "b");
    expect(reached).toBe(true);
    expect(collected.map((r) => r.text)).toEqual(["A", "Z"]);

    expect(() => collectLinkedResources(tree, [], null, false, "missing")).toThrow();
  });

  it("includes direct base exported concepts with defining module origins and falls back on parse errors", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-inspect-base-"));
    tempDirs.push(dir);

    fs.writeFileSync(path.join(dir, "common.plain"), "***definitions***\n\n- :Seed: origin.\n\n***implementation reqs***\n\n- Req.\n");
    fs.writeFileSync(
      path.join(dir, "b.plain"),
      '---\nimports: common\nexported_concepts: ":Fruit:"\n---\n***definitions***\n\n- :Fruit: from :Seed:.\n- :Hidden: secret.\n\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# f\n\nBody\n',
    );
    fs.writeFileSync(path.join(dir, "child.plain"), "---\nbase: b\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# c\n\nBody\n");

    const concepts = conceptsOf(path.join(dir, "child.plain"), [dir]).filter((c) => c.module !== null);
    expect(concepts).toEqual([
      { concept: ":Fruit:", definition: "from :Seed:.", module: "b" },
      { concept: ":Seed:", definition: "origin.", module: "common" },
    ]);

    // Comma-separated declaration shares the same body-only definition text
    fs.writeFileSync(
      path.join(dir, "shared.plain"),
      "***definitions***\n\n- :Person:, :Buyer: **pays** a :User:.\n- :User: is a person.\n\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# s\n\nBody\n",
    );
    const sharedConcepts = conceptsOf(path.join(dir, "shared.plain"), [dir]).filter((c) => c.module !== null);
    expect(sharedConcepts.slice(0, 2)).toEqual([
      { concept: ":Person:", definition: "**pays** a :User:.", module: "shared" },
      { concept: ":Buyer:", definition: "**pays** a :User:.", module: "shared" },
    ]);

    // Fallback when entry fails to parse and has a missing import and missing base
    fs.writeFileSync(
      path.join(dir, "broken.plain"),
      "---\nimports:\n  - missing\n  - common\nbase:\n  - b\n  - nowhere\n---\n***definitions***\n- :Local: broken.\n",
    );
    const fallback = conceptsOf(path.join(dir, "broken.plain"), [dir]).filter((c) => c.module !== null);
    expect(fallback).toEqual([
      { concept: ":Seed:", definition: "origin.", module: "common" },
      { concept: ":Local:", definition: "broken.", module: "broken" },
      { concept: ":Fruit:", definition: "from :Seed:.", module: "b" },
    ]);
  });

  it("returns parsed local sections in readModule when an import or link target is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-inspect-missing-"));
    tempDirs.push(dir);

    const viewMissingLink = path.join(dir, "view.plain");
    fs.writeFileSync(
      viewMissingLink,
      "---\npriority: 1\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# show\n\nSee [Guide](guide.md).\n",
    );
    expect(() => plainFileParser(viewMissingLink, [dir])).toThrow(/guide\.md/);
    const inspectedLink = readModule("view", viewMissingLink, [dir]);
    expect(inspectedLink.parsed).toBeDefined();
    const funcs = functionalitiesOf(inspectedLink.parsed!.plainSource);
    expect(funcs.map((f) => f.id)).toEqual(["show"]);
    const bodyNode = funcs[0]!.body[0]!;
    expect(bodyNode.position?.start.line).toBe(12);
    expect(renderToMarkdown(bodyNode).trim()).toBe("See `[resource]Guide`.");
    expect(linksIn(bodyNode).map((l) => ({ text: l.text, target: l.target }))).toEqual([{ text: "Guide", target: "guide.md" }]);

    const viewMissingImport = path.join(dir, "view2.plain");
    fs.writeFileSync(
      viewMissingImport,
      "---\nimports: [absent]\n---\n***definitions***\n\n- :Local: def.\n\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# show\n\nDisplay local.\n",
    );
    expect(() => plainFileParser(viewMissingImport, [dir])).toThrow(/absent/);
    const inspectedImport = readModule("view2", viewMissingImport, [dir]);
    expect(inspectedImport.parsed).toBeDefined();
    expect(functionalitiesOf(inspectedImport.parsed!.plainSource).map((f) => f.id)).toEqual(["show"]);
    expect(inspectedImport.definitions.find((d) => d.module === "view2")).toBeDefined();
  });
});
