import { describe, expect, it } from "vitest";
import {
  conceptBeingTyped,
  definitionText,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConcepts,
  formatCyclesError,
  sortDefinitions,
  validateConcepts,
} from "../../src/plain/concepts.ts";
import { simpleCycles, stronglyConnectedComponents } from "../../src/plain/cycles.ts";
import { DEFINITIONS, FUNCTIONAL_REQUIREMENTS, type MarshalledPlainSource, type MementoItem } from "../../src/plain/memento.ts";

describe("plain:recognise-concepts", () => {
  it("finds complete concepts with half-open offsets and detects trailing unfinished concepts", () => {
    expect(findConcepts("a :x_2: b")).toEqual([{ concept: ":x_2:", start: 2, end: 7 }]);
    expect(conceptBeingTyped("a :x_2:")).toBeUndefined();
    expect(conceptBeingTyped("Then :Us")).toEqual({ typed: ":Us", start: 5 });
    expect(conceptBeingTyped("Then :")).toEqual({ typed: ":", start: 5 });
    expect(conceptBeingTyped("Then :User:")).toBeUndefined();
    expect(conceptBeingTyped("Then :User: and")).toBeUndefined();
    expect(conceptBeingTyped("use :Foo_1")).toEqual({ typed: ":Foo_1", start: 4 });
  });

  it("extracts body-only definition text for single and comma-separated declarations", () => {
    expect(definitionText("- :User: is a person who signs up.")).toBe("is a person who signs up.");
    expect(definitionText("- :Order: is what a :User: pays for.")).toBe("is what a :User: pays for.");
    expect(definitionText("- :Person:, :Buyer: **pays** a :User:.")).toBe("**pays** a :User:.");
    expect(extractConceptsFromDefinition("- :Person:, :Buyer: **pays** a :User:.")).toEqual([[":Person:", ":Buyer:"], []]);
    expect(extractConceptsFromText("Use :Alpha: and :Beta:.")).toEqual([":Alpha:", ":Beta:"]);
  });

  it("validates malformed declarations, duplicates, reserved built-ins, and undefined references", () => {
    const source: MarshalledPlainSource = {
      [DEFINITIONS]: [
        { markdown: "- No concept here" },
        { markdown: "- :User: is a person." },
        { markdown: "- :User: is duplicated." },
        { markdown: "- :Implementation: overrides built-in." },
      ],
      [FUNCTIONAL_REQUIREMENTS]: [{ id: "go", markdown: "Use :Missing:.", linked_resources: [], conformance_tests: [], acceptance_tests: [] }],
    };
    const errors = validateConcepts(source);
    expect(errors.some((e) => e.includes("No concept here"))).toBe(true);
    expect(errors.some((e) => e.includes(":User:") && e.includes(":Implementation:") && e.includes("defined multiple times"))).toBe(true);
    expect(errors.some((e) => e.includes(":Missing:") && e.includes("not defined"))).toBe(true);
  });
});

describe("plain:order-definitions", () => {
  it("orders definitions before dependants including nested bullets and keeps peer order", () => {
    const defs: MementoItem[] = [{ markdown: "- :B: is b.\n  - refers to :A: and :Implementation:" }, { markdown: "- :C: is c." }, { markdown: "- :A: is a." }];
    sortDefinitions(defs);
    expect(defs.map((d) => extractConceptsFromDefinition(d.markdown)[0][0])).toEqual([":C:", ":A:", ":B:"]);
  });

  it("reports closed cycles in exact format and truncates past ten cycles", () => {
    const defs: MementoItem[] = [{ markdown: "- :Plain: uses :Directives:." }, { markdown: "- :Directives: uses :Plain:." }];
    expect(() => sortDefinitions(defs)).toThrow(
      "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.\n\nCycle 1: :Plain: -> :Directives: -> :Plain:\n- :Plain: uses :Directives:.\n- :Directives: uses :Plain:.",
    );

    const graph = new Map<string, string[]>();
    const map = new Map<string, MementoItem>();
    const nodes = [":N1:", ":N2:", ":N3:", ":N4:", ":N5:"];
    for (const n of nodes) {
      graph.set(
        n,
        nodes.filter((o) => o !== n),
      );
      map.set(n, { markdown: `- ${n} links others.` });
    }
    expect(stronglyConnectedComponents(graph)).toHaveLength(1);
    expect([...simpleCycles(graph, 11)]).toHaveLength(11);
    const err = formatCyclesError(graph, map);
    expect(err).toContain("Found more than 10 cycles");
    expect(err).toContain("Showing the first 10.");
  });
});
