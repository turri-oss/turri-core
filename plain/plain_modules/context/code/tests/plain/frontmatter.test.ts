import { describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  OUTDATED_DIRECTIVES,
  REQUIRED_CONCEPTS_DIRECTIVE,
  normalizeLineEndings,
  readPlainSourceMetadata,
  restoreStrippedLines,
} from "../../src/plain/frontmatter.ts";

describe("read-directives", () => {
  it("normalizes CRLF/CR frontmatter, preserves unrelated keys and returns trimmed body", () => {
    const src = "---\r\nimports: common\r\npriority: 3\r\n---\r\n\r\nHello\r\n";
    const post = readPlainSourceMetadata(src, "app");
    expect(post.metadata[IMPORTS_DIRECTIVE]).toEqual(["common"]);
    expect(post.metadata.priority).toBe(3);
    expect(post.content).toBe("Hello");
  });

  it("normalizes concept lists including nonempty mappings and literal null", () => {
    const src = ["---", "exported_concepts: ':User:'", "required_concepts:", "  - ':Account:'", "  - key: null", "---", "Body"].join("\n");
    const post = readPlainSourceMetadata(src, "app");
    expect(post.metadata[EXPORTED_CONCEPTS_DIRECTIVE]).toEqual(["- :User:"]);
    expect(post.metadata[REQUIRED_CONCEPTS_DIRECTIVE]).toEqual(["- :Account:", "- key: null"]);
  });

  it("accepts empty arrays and returns empty metadata for non-mapping or absent frontmatter", () => {
    expect(readPlainSourceMetadata("---\nimports: []\nbase: []\n---\nText").metadata).toEqual({
      [IMPORTS_DIRECTIVE]: [],
      [BASE_DIRECTIVE]: [],
    });
    expect(readPlainSourceMetadata("---\n- not-a-map\n---\nText").metadata).toEqual({});
    expect(readPlainSourceMetadata("Just body\r").content).toBe("Just body");
    expect(normalizeLineEndings("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("reports merge guidance before rename guidance for outdated directives", () => {
    expect(OUTDATED_DIRECTIVES).toEqual({ requires: "base", import: "imports" });
    expect(() => readPlainSourceMetadata("---\nrequires: a\nbase: b\nimport: c\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nrequires: a\nbase: b\nimport: c\n---\nBody", "app")).toThrow(/Merge the entries into `base:`/);
    expect(() => readPlainSourceMetadata("---\nimport: c\n---\nBody", "app")).toThrow(/Rename it to `imports:`/);
  });

  it("rejects invalid YAML, empty directives, mappings and mistyped entries with Python-style formatting", () => {
    expect(() => readPlainSourceMetadata("---\nimports: [\n---\nBody", "app")).toThrow(/Invalid frontmatter/);
    expect(() => readPlainSourceMetadata("---\nimports:\n---\nBody", "app")).toThrow(/empty `imports:`/);
    expect(() => readPlainSourceMetadata("---\nimports:\n  a: b\n---\nBody", "app")).toThrow(/mapping under `imports:`/);
    expect(() => readPlainSourceMetadata("---\nimports:\n  - ''\n---\nBody", "app")).toThrow(/empty entry under `imports:`/);
    expect(() => readPlainSourceMetadata("---\nimports:\n  - true\n---\nBody", "app")).toThrow(/`True`/);
    expect(() => readPlainSourceMetadata("---\nrequired_concepts:\n  - {}\n---\nBody", "app")).toThrow(/`\{\}`/);
  });

  it("restores leading newlines across stripped frontmatter", () => {
    const src = "---\nimports: []\n---\n\n***functional specs***\n# ok\n";
    const post = readPlainSourceMetadata(src, "m");
    const restored = restoreStrippedLines(src, post.content);
    expect(restored.startsWith("\n\n\n\n***functional specs***")).toBe(true);
  });
});
