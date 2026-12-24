import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { checkForLinkedResources, findLinkedResources, hasScheme, linksIn, parseNoting, resolveLinkedResource } from "../../src/plain/linked-resources.ts";
import { parseMarkdown } from "../../src/plain/markdown.ts";
import { newPlainSource, readSections } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:track-links", () => {
  it("records first child value and written target for valid relative links", () => {
    const dir = makeTempDir("plain-links-");
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "start.md"), "Hello");

    const doc = parseMarkdown("***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\nSee [Guide](docs/start.md).");
    const parsed = newPlainSource();
    readSections(parsed, doc, "m");
    checkForLinkedResources(parsed, [dir]);
    const links = linksIn(doc);
    expect(links).toHaveLength(1);
    expect(findLinkedResources([doc], [dir])).toEqual([{ text: "Guide", target: "docs/start.md" }]);
  });

  it("rejects absolute paths, URI schemes, .plain targets, and invalid child counts", () => {
    const dir = makeTempDir("plain-links-bad-");
    writeFileSync(join(dir, "other.plain"), "x");
    expect(hasScheme("https://example.com")).toBe(true);
    expect(hasScheme("docs/a.md")).toBe(false);

    expect(() => findLinkedResources([parseMarkdown("[Web](https://example.com)")], [dir])).toThrow(PlainSyntaxError);
    expect(() => findLinkedResources([parseMarkdown("[Abs](/etc/hosts)")], [dir])).toThrow(PlainSyntaxError);
    expect(() => findLinkedResources([parseMarkdown("[Mod](other.plain)")], [dir])).toThrow(/is a \.plain file/);
    expect(() => findLinkedResources([parseMarkdown("[a *b*](x.md)")], [dir])).toThrow(/Link must have text specified/);
  });

  it("stops at the first existing target even when it is a directory, blocking a later file", () => {
    const first = makeTempDir("plain-link-first-");
    const second = makeTempDir("plain-link-second-");
    writeFileSync(join(second, "guide.md"), "ok");

    expect(resolveLinkedResource([first, second], "guide.md")).toBe(resolve(second, "guide.md"));

    mkdirSync(join(first, "guide.md"));
    expect(() => findLinkedResources([parseMarkdown("[Guide](guide.md)")], [first, second])).toThrow(
      `must be a file (resolved to ${resolve(first, "guide.md")}).`,
    );

    rmSync(join(first, "guide.md"), { recursive: true });
    expect(resolveLinkedResource([first, second], "guide.md")).toBe(resolve(second, "guide.md"));
  });

  it("lists numbered search folders on miss and records attempted paths via parseNoting", () => {
    const first = makeTempDir("plain-miss-1-");
    const second = makeTempDir("plain-miss-2-");
    const { error, linked } = parseNoting(() => {
      findLinkedResources([parseMarkdown("[Doc](x.md)")], [first, second], " in test plain file 'tests/m/a.plain', scenario `s1`");
    });
    expect(error).toBeInstanceOf(PlainSyntaxError);
    expect((error as Error).message).toMatch(
      new RegExp(
        `Link x\\.md in test plain file .* does not exist[\\s\\S]*1\\. ${resolve(first).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*2\\. ${resolve(second).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
      ),
    );
    expect(linked).toEqual([resolve(first, "x.md"), resolve(second, "x.md")]);
  });
});
