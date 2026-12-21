import { describe, expect, it } from "vitest";
import { buildPlainDiffPrompt, describeMementoChange, reviewedMemento } from "../../src/regenerate/prompt.ts";
import { unitReviewTask } from "../../src/review/unit-review.ts";
import { changesBetween, serializeTree } from "../../src/plan/plain-steps.ts";

describe("the exact change shown to an agent", () => {
  it("pairs definitions by concept, omits moves and orders mixed changes by section", () => {
    const resource = (digest: string) => JSON.stringify({ markdown: "See the file.", linked_resources: [{ target: "guide.txt", digest }], module: "base" });
    const moved = JSON.stringify({ markdown: "- :Moved: unchanged." });
    const text = describeMementoChange(
      [
        { id: "req", section: "implementation reqs", kind: "change", position: 3, before: resource("one"), after: resource("two") },
        {
          id: "read",
          section: "base functional specs",
          kind: "remove",
          position: 1,
          before: JSON.stringify({ id: "read", module: "base", markdown: "Read." }),
        },
        {
          id: "write",
          section: "functional specs",
          kind: "change",
          position: 1,
          before: JSON.stringify({ id: "write", markdown: "Before.", regenerate_again: true }),
          after: JSON.stringify({ id: "write", markdown: "After." }),
        },
        {
          id: "replace",
          section: "definitions",
          kind: "change",
          position: 1,
          before: JSON.stringify({ markdown: "- :Old: is gone." }),
          after: JSON.stringify({ markdown: "- :New: is here." }),
        },
        { id: "back", section: "definitions", kind: "add", position: 2, after: JSON.stringify({ markdown: "- :Old: is back." }) },
        { id: "out", section: "definitions", kind: "remove", position: 2, before: moved },
        { id: "in", section: "definitions", kind: "add", position: 3, after: moved },
      ],
      "app",
    );
    expect(text).toBe(`<definitions change="1 added, 1 changed">
Changed:
  :Old:
    before:
      - :Old: is gone.
    now:
      - :Old: is back.
Added:
  - :New: is here.
</definitions>

<implementation reqs change="1 changed">
Changed:
  item 3 of module \`base\`
    its text is as it was:
      See the file.
    what guide.txt holds changed - it is in <linked resources> as it is now: make the code match it
</implementation reqs>

<functional specs change="1 to regenerate again">
To regenerate again - built already, and regenerated again:
  functional spec \`app:write\`
    before:
      Before.
    now:
      After.
</functional specs>

<functional specs of the base modules change="1 removed">
Removed:
  functional spec \`base:read\`:
  Read.
</functional specs of the base modules>`);
  });

  it("falls back to the no-change message for moves and test requirements alone", () => {
    const moved = "- :Keep: stays the same.";
    expect(
      describeMementoChange([
        { id: "test", section: "test reqs", kind: "add", position: 1, after: "Not for the coder." },
        { id: "remove", section: "definitions", kind: "remove", position: 1, before: moved },
        { id: "add", section: "definitions", kind: "add", position: 2, after: moved },
      ]),
    ).toBe("Nothing the code is built from changes: the change is only in how the memento is laid out, or in the test reqs.");
  });
});

/** A tree with its definitions, its reqs, and its functional specs - each a func-id and its text. */
const tree = (definitions: string[], reqs: string[], specs: Array<[string, string]>) => ({
  definitions: definitions.map((markdown) => ({ markdown })),
  "implementation reqs": reqs.map((markdown) => ({ markdown })),
  "functional specs": specs.map(([id, markdown]) => ({ id, markdown })),
});

describe("a functional spec regenerated again, as the coding agent reads it", () => {
  it("is told apart from a change - to regenerate again, with its text as it is now", () => {
    const marked = tree(
      [],
      [],
      [
        ["log-in", "Log in with a token."],
        ["show-feed", "Show the feed."],
      ],
    ) as Record<string, unknown>;
    const specs = (marked["functional specs"] as Array<{ markdown: string }>).map((entry, index) =>
      index === 1 ? { ...entry, regenerate_again: true } : entry,
    );
    const text = describeMementoChange(changesBetween(serializeTree({ ...marked, "functional specs": specs }), serializeTree(marked)));
    expect(text).toContain('<functional specs change="1 to regenerate again">');
    expect(text).toContain("To regenerate again - built already, and regenerated again:\n  functional spec `show-feed`:\n    Show the feed.");
    expect(text).not.toContain("before:");
  });
});

describe("a memento change, as the coding agent reads it", () => {
  const before = tree(
    ["- :Api: is the API, described in `api.md`.", "- :Token: is a token."],
    ["- :Implementation: builds photo URLs from `photo_url`."],
    [["log-in", "Log in with :Token:."]],
  );
  const after = tree(
    ["- :Page: is a page.", "- :Api: is the API, defined by `api.yaml`.", "- :Token: is a token for 7 days.", "- :Feed: is the list on :Page:."],
    ["- :Implementation: builds photo URLs from the `photo_url` of :Page:."],
    [
      ["log-in", "Log in with :Token:."],
      ["show-feed", "Show :Feed: at `/`.\n  - Newest first."],
    ],
  );
  const text = describeMementoChange(changesBetween(serializeTree(before), serializeTree(after)));

  it("is told section by section, each with what was added, changed and removed", () => {
    expect(text).toMatch(/^<definitions change="2 added, 2 changed">\n/);
    expect(text).toContain('<implementation reqs change="1 changed">');
    expect(text).toContain('<functional specs change="1 added">');
    // Each section in its tag, closed - the tags every agent reads a memento in, never the ***headings*** of the file.
    for (const tag of ["definitions", "implementation reqs", "functional specs"]) expect(text).toContain(`</${tag}>`);
    expect(text).not.toContain("***");
  });

  it("names a changed definition by its concept, with its text before and now - a reworded one is not a removal and an addition", () => {
    expect(text).toContain(":Api:\n    before:\n      - :Api: is the API, described in `api.md`.\n    now:\n      - :Api: is the API, defined by `api.yaml`.");
    expect(text).toContain(":Token:\n    before:");
    expect(text).not.toContain("Removed:");
  });

  it("tells a new functional spec by its func-id, whole", () => {
    expect(text).toContain("  functional spec `show-feed`:\n  Show :Feed: at `/`.\n    - Newest first.");
  });

  it("lists every definition the change adds as added, marking none as needing no code", () => {
    expect(text).toContain("Added:\n  - :Page: is a page.\n  - :Feed: is the list on :Page:.");
    expect(text).not.toMatch(/no code|vocabulary/);
  });

  it("goes into the prompt in place of the raw diff", () => {
    const prompt = buildPlainDiffPrompt({
      moduleName: "app",
      diff: "@@ -1 +1 @@\n-raw\n+diff",
      changes: changesBetween(serializeTree(before), serializeTree(after)),
      mementoSections: { definitions: [], "implementation reqs": [], "test reqs": [], "functional specs": [] } as never,
      funcIds: [],
      required: [],
      linkedResources: [],
      empty: false,
    });
    expect(prompt).toContain('<memento change>\n<definitions change="2 added, 2 changed">');
    expect(prompt).not.toContain("+diff");
  });

  it("is what the unit test review is shown too, told that behaviour is what a functional spec or a req states", () => {
    const memento = reviewedMemento({
      moduleName: "app",
      mementoSections: { definitions: [], "implementation reqs": [], "test reqs": [], "functional specs": [] } as never,
      funcIds: [],
      change: text,
    });
    const prompt = unitReviewTask({ buildDir: "/code", what: "the memento change to module `app`", memento, forChange: true });
    expect(prompt).toContain(`<new in this work>\n<memento change>\n${text}\n</memento change>\n</new in this work>`);
    expect(prompt).toContain("Behaviour is what a functional spec or an implementation req states.");
    expect(prompt).toContain("a page, a component or a record that only <definitions> name");
  });
});

describe("a functional spec with acceptance scenarios, in a memento change", () => {
  // As the parser gives them: each scenario its id and its text.
  const withTests = (specs: Array<{ id: string; markdown: string; tests: Array<[string, string]> }>) => ({
    "functional specs": specs.map(({ id, markdown, tests }) => ({ id, markdown, acceptance_tests: tests.map(([scenario, text]) => ({ id: scenario, text })) })),
  });
  const before = withTests([
    { id: "cube-ray", markdown: "A :Cube: is intersected by a :Ray:.", tests: [["through", "ray(point(5,0.5,0), vector(-1,0,0)) should give T 4 and 6."]] },
  ]);
  const after = withTests([
    {
      id: "cube-ray",
      markdown: "A :Cube: is intersected by a :Ray:.",
      tests: [
        ["through", "ray(point(5,0.5,0), vector(-1,0,0)) should give T 4 and 6."],
        ["misses", "ray(point(2,2,0), vector(0,0,-1)) should give no intersections."],
      ],
    },
    {
      id: "cube-normal",
      markdown: "A :Cube: has a normal on each face.",
      tests: [["faces", "The normal at (1,0.5,-0.8) should be (1,0,0)\nand at (-1,-0.2,0.9) should be (-1,0,0)."]],
    },
  ]);
  const text = describeMementoChange(changesBetween(serializeTree(before), serializeTree(after)));

  it("shows each scenario's id and text, never the object it is parsed into", () => {
    expect(text).not.toContain("[object Object]");
    expect(text).toContain(
      "      <acceptance tests>\n        # through\n        ray(point(5,0.5,0), vector(-1,0,0)) should give T 4 and 6.\n        # misses\n        ray(point(2,2,0), vector(0,0,-1)) should give no intersections.",
    );
  });

  it("keeps a scenario of several lines under its tag, each line indented", () => {
    expect(text).toContain(
      "  <acceptance tests>\n    # faces\n    The normal at (1,0.5,-0.8) should be (1,0,0)\n    and at (-1,-0.2,0.9) should be (-1,0,0).\n    </acceptance tests>",
    );
  });
});
