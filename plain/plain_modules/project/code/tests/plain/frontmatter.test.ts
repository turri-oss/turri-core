import { describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  REQUIRED_CONCEPTS_DIRECTIVE,
  normalizeLineEndings,
  readPlainSourceMetadata,
  restoreStrippedLines,
} from "../../src/plain/frontmatter.ts";

describe("plain:read-directives", () => {
  it("normalizes CRLF and CR line endings", () => {
    expect(normalizeLineEndings("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });

  it("reads CRLF frontmatter with single string import and preserves unrelated keys", () => {
    const src = "---\r\nimports: common\r\npriority: 3\r\n---\r\nHello\r\n";
    const post = readPlainSourceMetadata(src, "app");
    expect(post.metadata[IMPORTS_DIRECTIVE]).toEqual(["common"]);
    expect(post.metadata["priority"]).toBe(3);
    expect(post.content).toBe("Hello");
  });

  it("normalizes module and concept lists including concept mapping entries", () => {
    const src = [
      "---",
      "imports:",
      "  - shared",
      "base: core",
      "exported_concepts:",
      '  - ":Alpha:"',
      "  - :Beta: description",
      'required_concepts: ":Gamma:"',
      "---",
      "Body text",
    ].join("\n");
    const post = readPlainSourceMetadata(src, "mod");
    expect(post.metadata[IMPORTS_DIRECTIVE]).toEqual(["shared"]);
    expect(post.metadata[BASE_DIRECTIVE]).toEqual(["core"]);
    expect(post.metadata[EXPORTED_CONCEPTS_DIRECTIVE]).toEqual(["- :Alpha:", "- :Beta: description"]);
    expect(post.metadata[REQUIRED_CONCEPTS_DIRECTIVE]).toEqual(["- :Gamma:"]);
    expect(post.content).toBe("Body text");
  });

  it("expands mapping entries with null values in concept lists", () => {
    const src = "---\nexported_concepts:\n  - :Foo:\n---\nBody";
    const post = readPlainSourceMetadata(src, "mod");
    expect(post.metadata[EXPORTED_CONCEPTS_DIRECTIVE]).toEqual(["- :Foo: null"]);
  });

  it("returns empty metadata for empty or non-mapping frontmatter and preserves body", () => {
    expect(readPlainSourceMetadata("---\n---\nHello")).toEqual({ metadata: {}, content: "Hello" });
    expect(readPlainSourceMetadata("---\n- just a list\n---\nHello")).toEqual({ metadata: {}, content: "Hello" });
    expect(readPlainSourceMetadata("No frontmatter\n")).toEqual({ metadata: {}, content: "No frontmatter" });
  });

  it("restores leading newlines across stripped frontmatter", () => {
    const raw = "---\nimports: a\n---\n\n***definitions***\n- :X: is x.";
    const post = readPlainSourceMetadata(raw);
    const restored = restoreStrippedLines(raw, post.content);
    const lines = restored.split("\n");
    expect(lines[4]).toBe("***definitions***");
  });

  it("reports invalid YAML frontmatter as PlainSyntaxError", () => {
    expect(() => readPlainSourceMetadata("---\nimports: [a\n---\nBody", "app")).toThrow(PlainSyntaxError);
  });

  it("rejects blank, mistyped, and top-level mapping directive entries", () => {
    expect(() => readPlainSourceMetadata("---\nimports:\n---\nBody", "app")).toThrow(/empty `imports:`/);
    expect(() => readPlainSourceMetadata("---\nimports:\n  - ''\n---\nBody", "app")).toThrow(/empty entry under `imports:`/);
    expect(() => readPlainSourceMetadata("---\nimports:\n  a: b\n---\nBody", "app")).toThrow(/mapping under `imports:`/);
    expect(() => readPlainSourceMetadata("---\nbase: 42\n---\nBody", "app")).toThrow(/invalid entry under `base:` \(`42`\)/);
    expect(() => readPlainSourceMetadata("---\nexported_concepts:\n  - true\n---\nBody", "app")).toThrow(/`True`/);
  });

  it("checks merge guidance for old+new pairs before rename guidance for obsolete keys", () => {
    expect(() => readPlainSourceMetadata("---\nrequires: a\nbase: b\n---\nBody", "app")).toThrow(
      /declares both `requires:` and `base:`.*Merge the entries into `base:`/,
    );
    expect(() => readPlainSourceMetadata("---\nrequires: a\n---\nBody", "app")).toThrow(/uses `requires:`.*Rename it to `base:`/);
    expect(() => readPlainSourceMetadata("---\nimport: a\nimports: b\n---\nBody", "app")).toThrow(
      /declares both `import:` and `imports:`.*Merge the entries into `imports:`/,
    );
    expect(() => readPlainSourceMetadata("---\nimport: a\n---\nBody", "app")).toThrow(/uses `import:`.*Rename it to `imports:`/);
  });
});
