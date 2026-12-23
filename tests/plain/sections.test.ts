/**
 * Unit tests for section parsing and validation (`plain:read-sections`).
 */

import { describe, expect, it } from "vitest";
import { MissingFunctionalitiesError, PlainSyntaxError } from "../../src/plain/errors.ts";
import { parseMarkdown } from "../../src/plain/markdown.ts";
import { checkNoTestSections, newPlainSource, readSections } from "../../src/plain/sections.ts";

describe("plain:read-sections", () => {
  it("reads recognised sections in order and rejects test sections or misplaced content", () => {
    const doc = parseMarkdown("***definitions***\n\n- :A: is A.\n\n***functional specs***\n\n# my-spec\n\nDoes work.");
    const ps = newPlainSource();
    readSections(ps, doc, "app");
    expect((ps["functional specs"] as Array<{ id: string }>).map((f) => f.id)).toEqual(["my-spec"]);

    expect(() => checkNoTestSections("***conformance tests***\n", "app")).toThrow(PlainSyntaxError);

    const emptyFuncDoc = parseMarkdown("***functional specs***\n\n");
    expect(() => readSections(newPlainSource(), emptyFuncDoc, "app")).toThrow(MissingFunctionalitiesError);
  });

  it("rejects definitions not first, duplicate/unrecognised sections, non-list items, and invalid func-id/headings", () => {
    expect(() => readSections(newPlainSource(), parseMarkdown("***implementation reqs***\n\n- R1\n\n***definitions***\n\n- :A: a"), "app")).toThrow(
      PlainSyntaxError,
    );
    expect(() => readSections(newPlainSource(), parseMarkdown("***definitions***\n\n- :A: a\n\n***definitions***\n\n- :B: b"), "app")).toThrow(
      PlainSyntaxError,
    );
    expect(() => readSections(newPlainSource(), parseMarkdown("***Unknown:***\n- X"), "app")).toThrowError(
      new PlainSyntaxError(
        "Plain syntax error: Syntax error at line 1 in module 'app': Invalid section heading (`Unknown:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
      ),
    );
    expect(() =>
      readSections(newPlainSource(), parseMarkdown("***implementation reqs***\n\n- Req\n\n***functional specs***\n\n- Obsolete bullet."), "todo"),
    ).toThrowError(
      new PlainSyntaxError(
        "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`Obsolete bullet.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
      ),
    );
    expect(() => readSections(newPlainSource(), parseMarkdown("***implementation reqs***\nParagraph"), "app")).toThrow(PlainSyntaxError);
    expect(() => readSections(newPlainSource(), parseMarkdown("Loose text"), "app")).toThrow(PlainSyntaxError);
    expect(() => readSections(newPlainSource(), parseMarkdown("***functional specs***\n# Bad_Id\nBody"), "app")).toThrow(
      "Plain syntax error: Syntax error at line 2 in module 'app': Invalid func-id (`Bad_Id`). A func-id is lowercase letters and digits, with single hyphens between them.",
    );
    expect(() => readSections(newPlainSource(), parseMarkdown("***functional specs***\n# a\nBody\n# a\nBody2"), "app")).toThrow(
      /Syntax error at line 4 in module 'app': duplicate functional spec id 'a' \(first defined at line 2\)/,
    );
    expect(() => readSections(newPlainSource(), parseMarkdown("***functional specs***\n## a\nBody"), "app")).toThrow(PlainSyntaxError);
    expect(() => readSections(newPlainSource(), parseMarkdown("***functional specs***\n# a\n"), "app")).toThrow(PlainSyntaxError);
  });
});
