import { describe, expect, it } from "vitest";
import { InvalidFridArgument } from "../../src/plain/errors.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  collectItemResources,
  collectLinkedResources,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  getFirstFrid,
  getFrids,
  getFridsBefore,
  getFridsRange,
  getHashValue,
  getNextFrid,
  getPreviousFrid,
  hashText,
  hasScenarios,
  iterateFunctionalSpecs,
  mementoForFunction,
  NON_FUNCTIONAL_REQUIREMENTS,
  sectionMarkdown,
  testedFuncIds,
  type MarshalledPlainSource,
} from "../../src/plain/memento.ts";

function makeSampleTree(): MarshalledPlainSource {
  return {
    [DEFINITIONS]: [{ markdown: "- :App: is app.", linked_resources: [{ text: "Spec", target: "spec.md" }] }],
    [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: "- Use {{ lang }}.", code_variables: [{ name: "lang", value: "TS" }] }],
    [FUNCTIONAL_REQUIREMENTS]: [
      {
        id: "a",
        markdown: "One",
        linked_resources: [{ text: "Z", target: "z.md" }],
        [CONFORMANCE_TESTS]: [{ id: "c1", text: "Check A", linked_resources: [{ text: "S1", target: "s1.md" }] }],
        [ACCEPTANCE_TESTS]: [],
      },
      {
        id: "b",
        markdown: "Two {{ city }}",
        code_variables: [{ name: "city", value: "Oslo" }],
        linked_resources: [{ text: "A", target: "a.md" }],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [{ id: "a1", text: "Accept B" }],
      },
      {
        id: "c",
        markdown: "Three",
        linked_resources: [{ text: "M", target: "m.md" }],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [],
      },
    ],
  };
}

describe("plain:select-context and plain:inspect-resources", () => {
  it("builds prefix functional context, expands code variables, checks boundaries, ranges, and digests", () => {
    const tree = makeSampleTree();
    expect([...getFrids(tree)]).toEqual(["a", "b", "c"]);
    expect(getFirstFrid(tree)).toBe("a");
    expect(getPreviousFrid(tree, "a")).toBeNull();
    expect(getNextFrid(tree, "c")).toBeNull();
    expect(getNextFrid(tree, "a")).toBe("b");
    expect(getFridsBefore(tree, "b")).toEqual(["a"]);
    expect(getFridsRange(tree, "a", "b")).toEqual(["a", "b"]);
    expect(getFridsRange(tree, "b")).toEqual(["b", "c"]);
    expect(() => getFridsRange(tree, "c", "a")).toThrow(InvalidFridArgument);
    expect(() => getFridsBefore(tree, "nope")).toThrow(InvalidFridArgument);

    expect(hasScenarios((tree[FUNCTIONAL_REQUIREMENTS] as unknown[])[0])).toBe(true);
    expect(testedFuncIds(tree)).toEqual(["a", "b"]);

    const [sections, vars] = mementoForFunction(tree, "b");
    expect(sections[FUNCTIONAL_REQUIREMENTS]).toEqual(["One", "Two Oslo"]);
    expect(sections[NON_FUNCTIONAL_REQUIREMENTS]).toEqual(["- Use TS."]);
    expect(sections[ACCEPTANCE_TESTS]).toEqual([{ id: "a1", text: "Accept B" }]);
    expect(vars).toEqual({ lang: "TS", city: "Oslo" });

    const [unexpanded] = mementoForFunction(tree, "b", false);
    expect(unexpanded[FUNCTIONAL_REQUIREMENTS]).toEqual(["One", "Two {{ city }}"]);
    expect(sectionMarkdown(tree, DEFINITIONS)).toEqual(["- :App: is app."]);
    expect([...iterateFunctionalSpecs(tree)].map((entry) => entry.funcId)).toEqual(["a", "b", "c"]);

    expect(hashText("abc")).toBe(hashText("abc"));
    expect(getHashValue(tree)).toHaveLength(64);
  });

  it("collects linked resources through an optional frid sorted by label and rejects conflicts", () => {
    const tree = makeSampleTree();
    const resources: Array<{ text: string; target: string; sections: string[] }> = [];
    const reached = collectLinkedResources(tree, resources, [FUNCTIONAL_REQUIREMENTS], false, "b");
    expect(reached).toBe(true);
    expect(resources.map((r) => r.text)).toEqual(["A", "Z"]);
    const itemRes: Array<{ text: string; target: string; sections: string[] }> = [];
    collectItemResources(
      (tree[DEFINITIONS] as Array<{ markdown: string; linked_resources?: Array<{ text: string; target: string }> }>)[0]!,
      DEFINITIONS,
      itemRes,
    );
    expect(itemRes).toEqual([{ text: "Spec", target: "spec.md", sections: [DEFINITIONS] }]);

    const conflicting: MarshalledPlainSource = {
      [FUNCTIONAL_REQUIREMENTS]: [
        { id: "a", markdown: "One", linked_resources: [{ text: "Doc", target: "one.md" }], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] },
        { id: "b", markdown: "Two", linked_resources: [{ text: "Doc", target: "two.md" }], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] },
      ],
    };
    expect(() => collectLinkedResources(conflicting, [], null, false)).toThrow(/linked to multiple files/);
  });
});
