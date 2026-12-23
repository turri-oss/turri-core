/**
 * Unit tests for YAML frontmatter directive parsing (`plain:read-directives`).
 */

import { describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { normalizeLineEndings, readPlainSourceMetadata, restoreStrippedLines } from "../../src/plain/frontmatter.ts";

describe("plain:read-directives", () => {
  it("normalizes CRLF and CR to LF and restores stripped leading lines", () => {
    expect(normalizeLineEndings("a\r\nb\rc\n")).toBe("a\nb\nc\n");
    const src = "---\r\nimports: common\r\n---\r\nBody";
    const post = readPlainSourceMetadata(src, "app");
    expect(post.metadata["imports"]).toEqual(["common"]);
    expect(post.content).toBe("Body");
    expect(restoreStrippedLines(src, post.content)).toBe("\n\n\nBody");
  });

  it("expands concept mappings and rejects obsolete directives with guidance", () => {
    const post = readPlainSourceMetadata('---\nexported_concepts:\n  - ":Foo:"\n  - ":Bar:": null\n  - extra: 1\n---\nHello');
    expect(post.metadata["exported_concepts"]).toEqual(["- :Foo:", "- :Bar:: null", "- extra: 1"]);

    expect(() => readPlainSourceMetadata("---\nrequires: a\nbase: b\n---\n", "m")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nimport: a\n---\n", "m")).toThrow(/Rename it to `imports:`/);
  });

  it("preserves unrelated keys and normalises required_concepts", () => {
    const res = readPlainSourceMetadata('---\nimports: common\nrequired_concepts: ":User:"\ncustom: 42\n---\n\nBody\n', "app");
    expect(res.metadata["imports"]).toEqual(["common"]);
    expect(res.metadata["required_concepts"]).toEqual(["- :User:"]);
    expect(res.metadata["custom"]).toBe(42);
    expect(res.content).toBe("Body");
  });

  it("rejects invalid YAML, empty/null/blank/mistyped entries, mappings under list directives, and empty concept mappings", () => {
    expect(() => readPlainSourceMetadata("---\nimports: [unclosed\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nimports:\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nimports: '   '\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nimports: [123]\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nimports: { a: b }\n---\nBody", "app")).toThrow(PlainSyntaxError);
    expect(() => readPlainSourceMetadata("---\nexported_concepts: [{}]\n---\nBody", "app")).toThrow(PlainSyntaxError);
  });
});
