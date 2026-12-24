import { describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { parseMarkdown } from "../../src/plain/markdown.ts";
import {
  checkNoTestSections,
  functionalitiesOf,
  newPlainSource,
  readSections,
  sectionMarker,
  syntaxErrorAt,
  validateFunctionalitiesHaveImplementationReqs,
} from "../../src/plain/sections.ts";

describe("plain:read-sections", () => {
  it("reads valid sections with definitions first and preserves multi-block functional bodies", () => {
    const src = [
      "***definitions***",
      "- :App: is the app.",
      "",
      "***implementation reqs***",
      "- Use TypeScript.",
      "",
      "***functional specs***",
      "# z",
      "First",
      "",
      "- More",
      "",
      "# a",
      "Last",
    ].join("\n");
    const doc = parseMarkdown(src);
    expect(sectionMarker(doc.children![0]!)).toBe("definitions");
    const parsed = newPlainSource();
    readSections(parsed, doc, "demo");
    const funcs = functionalitiesOf(parsed);
    expect(funcs.map((f) => f.id)).toEqual(["z", "a"]);
    expect(funcs[0]!.body.length).toBe(2);
    expect(funcs[1]!.body.length).toBe(1);
    validateFunctionalitiesHaveImplementationReqs(parsed, "demo", false);
  });

  it("raises exact PlainSyntaxError for unknown section headings", () => {
    const src = "***definitions***\n\n***Nope:***\n";
    const parsed = newPlainSource();
    expect(() => readSections(parsed, parseMarkdown(src), "broken")).toThrow(
      "Plain syntax error: Syntax error at line 3 in module 'broken': Invalid section heading (`Nope:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
    );
  });

  it("raises exact PlainSyntaxError for obsolete bullet before first func-id", () => {
    const src = ["***implementation reqs***", "", "- A requirement.", "", "***functional specs***", "", "- A task can be added."].join("\n");
    const parsed = newPlainSource();
    expect(() => readSections(parsed, parseMarkdown(src), "todo")).toThrow(
      "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
    );
  });

  it("reports invalid func-id, duplicate func-id, empty body, duplicate section, definitions order, and test sections", () => {
    const invalidId = ["", "", "", "***implementation reqs***", "", "- Req.", "", "***functional specs***", "", "# Bad_ID", "Body"].join("\n");
    expect(() => readSections(newPlainSource(), parseMarkdown(invalidId), "m")).toThrow(
      "Plain syntax error: Syntax error at line 10 in module 'm': Invalid func-id (`Bad_ID`). A func-id is lowercase letters and digits, with single hyphens between them.",
    );

    const dupId = "***functional specs***\n# go\nOne\n# go\nTwo";
    expect(() => readSections(newPlainSource(), parseMarkdown(dupId), "m")).toThrow(/Duplicate func-id `go`.*line 2/);

    const emptyBody = "***functional specs***\n# go\n";
    expect(() => readSections(newPlainSource(), parseMarkdown(emptyBody), "m")).toThrow(/has no body/);

    const defsSecond = "***implementation reqs***\n- Req.\n\n***definitions***\n- :A: is a.";
    expect(() => readSections(newPlainSource(), parseMarkdown(defsSecond), "m")).toThrow(/definitions.*must be the first section/i);

    const dupSection = "***implementation reqs***\n- A.\n\n***implementation reqs***\n- B.";
    expect(() => readSections(newPlainSource(), parseMarkdown(dupSection), "m")).toThrow(/Duplicate section heading/);

    const nonList = "***implementation reqs***\nJust a paragraph.";
    expect(() => readSections(newPlainSource(), parseMarkdown(nonList), "m")).toThrow(PlainSyntaxError);

    const h2 = "***functional specs***\n## sub\nBody";
    expect(() => readSections(newPlainSource(), parseMarkdown(h2), "m")).toThrow(/Invalid heading level 2/);

    expect(() => checkNoTestSections("***conformance tests***\n# ok\nBody", "m")).toThrow(PlainSyntaxError);
    expect(syntaxErrorAt(3, "m")).toBe("Syntax error at line 3 in module 'm'");
  });
});
