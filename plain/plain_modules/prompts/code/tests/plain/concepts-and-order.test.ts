import { describe, expect, it } from "vitest";
import {
  conceptBeingTyped,
  definitionText,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConcepts,
  sortDefinitions,
  validateConcepts,
} from "../../src/plain/concepts.ts";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { DEFINITIONS, FUNCTIONAL_REQUIREMENTS, type MementoItem } from "../../src/plain/memento.ts";

describe("recognise-concepts", () => {
  it("extracts definitionText, declarations and body mentions separately", () => {
    expect(definitionText("- :User: is a person who signs up.")).toBe("is a person who signs up.");
    expect(definitionText("- :Person:, :Buyer: **pays** a :User:.")).toBe("**pays** a :User:.");
    expect(extractConceptsFromDefinition("- :Cart: is the :Order: a :User: is making, priced in :Money:.")).toEqual([[":Cart:"], []]);
    expect(extractConceptsFromText(definitionText("- :Cart: is the :Order: a :User: is making, priced in :Money:."))).toEqual([":Order:", ":User:", ":Money:"]);
  });

  it("finds complete concepts and unfinished concepts without reusing closing colons", () => {
    expect(findConcepts("a :x_2:")).toEqual([{ concept: ":x_2:", start: 2, end: 7 }]);
    expect(conceptBeingTyped("a :x_2:")).toBeUndefined();
    expect(conceptBeingTyped("Then :Us")).toEqual({ typed: ":Us", start: 5 });
    expect(conceptBeingTyped("Then :")).toEqual({ typed: ":", start: 5 });
    expect(conceptBeingTyped("Then :User:")).toBeUndefined();
    expect(conceptBeingTyped("Then :User: and")).toBeUndefined();
    expect(conceptBeingTyped("use :Foo_1")).toEqual({ typed: ":Foo_1", start: 4 });
  });

  it("validates declarations, duplicates and undefined references", () => {
    const errors = validateConcepts({
      [DEFINITIONS]: [{ markdown: "- :User: is a person." }, { markdown: "- :User: again." }, { markdown: "- bad bullet" }],
      [FUNCTIONAL_REQUIREMENTS]: [{ id: "go", markdown: "Use :Ghost:.", linked_resources: [], conformance_tests: [], acceptance_tests: [] }],
    });
    expect(errors.some((e) => e.includes("Invalid definition text"))).toBe(true);
    expect(errors.some((e) => e.includes("defined multiple times: :User: ."))).toBe(true);
    expect(errors.some((e) => e.includes("Concept :Ghost: is not defined"))).toBe(true);
  });
});

describe("order-definitions", () => {
  it("sorts dependencies before dependants and formats cycle errors", () => {
    const items: MementoItem[] = [{ markdown: "- :B: uses :A:.\n  - also :Implementation:" }, { markdown: "- :A: is root." }];
    sortDefinitions(items);
    expect(items.map((i) => i.markdown)).toEqual(["- :A: is root.", "- :B: uses :A:.\n  - also :Implementation:"]);

    const cyclic: MementoItem[] = [{ markdown: "- :Plain: uses :Directives:." }, { markdown: "- :Directives: uses :Plain:." }];
    expect(() => sortDefinitions(cyclic)).toThrow(PlainSyntaxError);
    expect(() => sortDefinitions(cyclic)).toThrow(
      [
        "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.",
        "",
        "Cycle 1: :Plain: -> :Directives: -> :Plain:",
        "- :Plain: uses :Directives:.",
        "- :Directives: uses :Plain:.",
      ].join("\n"),
    );
  });
});
