/**
 * Unit tests for concept recognition and dependency ordering (`plain:recognise-concepts`, `plain:order-definitions`).
 */

import { describe, expect, it } from "vitest";
import { conceptBeingTyped, definitionText, extractConceptsFromDefinition, findConcepts, sortDefinitions, validateConcepts } from "../../src/plain/concepts.ts";

describe("plain:recognise-concepts & plain:order-definitions", () => {
  it("finds concepts with half-open offsets and detects trailing unfinished concepts", () => {
    expect(findConcepts("a :x_2:b")).toEqual([{ concept: ":x_2:", start: 2, end: 7 }]);
    expect(conceptBeingTyped(":Done:")).toBeUndefined();
    expect(conceptBeingTyped("Then :")).toEqual({ typed: ":", start: 5 });
    expect(conceptBeingTyped("use :Foo_1")).toEqual({ typed: ":Foo_1", start: 4 });
    expect(definitionText("- :Person:, :Buyer: **pays** a :User:.")).toBe("**pays** a :User:.");
  });

  it("extracts comma-separated definitions and sorts dependencies before dependants", () => {
    const [defs, refs] = extractConceptsFromDefinition("- :A:, :B: uses :C: and :Implementation:");
    expect(defs).toEqual([":A:", ":B:"]);
    expect(refs).toEqual([":C:", ":Implementation:"]);

    const items = [{ markdown: "- :B: uses :A:" }, { markdown: "- :A: is base" }];
    sortDefinitions(items);
    expect(items.map((i) => i.markdown)).toEqual(["- :A: is base", "- :B: uses :A:"]);

    expect(() => sortDefinitions([{ markdown: "- :X: uses :Y:" }, { markdown: "- :Y: uses :X:" }])).toThrow(
      "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.\n\nCycle 1: :X: -> :Y: -> :X:\n- :X: uses :Y:\n- :Y: uses :X:",
    );
    expect(() => sortDefinitions([{ markdown: "- :A: uses :B:" }, { markdown: "- :B: uses :C:" }, { markdown: "- :C: uses :A:" }])).toThrow(
      "Cycle 1: :A: -> :B: -> :C: -> :A:",
    );
    const manyCycles = Array.from({ length: 11 }, (_, i) => [{ markdown: `- :M${i}a: uses :M${i}b:` }, { markdown: `- :M${i}b: uses :M${i}a:` }]).flat();
    expect(() => sortDefinitions(manyCycles)).toThrow(/Found more than 10 cycles in concept definitions/);

    expect(validateConcepts({ definitions: [{ markdown: "- :Implementation: override" }] })).toHaveLength(1);
  });

  it("reports duplicate/malformed declarations, undefined refs, and orders sub-bullet/peer definitions", () => {
    expect(validateConcepts({ definitions: [{ markdown: "- :A: one" }, { markdown: "- :A: two" }] })).toHaveLength(1);
    expect(validateConcepts({ definitions: [{ markdown: "- no concept" }] })).toHaveLength(1);
    expect(validateConcepts({ definitions: [{ markdown: "- :A: uses :Missing:" }] })).toHaveLength(1);

    const items = [{ markdown: "- :B:\n  - uses :A:" }, { markdown: "- :A: base" }, { markdown: "- :C: peer" }];
    sortDefinitions(items);
    expect(items.map((i) => i.markdown)).toEqual(["- :A: base", "- :C: peer", "- :B:\n  - uses :A:"]);
  });
});
