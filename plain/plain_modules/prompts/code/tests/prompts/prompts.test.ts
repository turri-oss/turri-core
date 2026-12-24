import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import * as promptsIndex from "../../src/prompts/index.ts";
import { formatPrompt, promptLibrary, promptPartials, PROMPTS_DIR, promptValues } from "../../src/prompts/prompts.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-prompts-"));
  tempDirs.push(dir);
  return dir;
}

function writePrompt(root: string, name: string, content: string): string {
  const file = join(root, `${name}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  return file;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("inspect-prompts", () => {
  it("exposes only the declared re-exports at src/prompts/index.ts", () => {
    expect(Object.keys(promptsIndex).sort()).toEqual(["formatPrompt", "formatRulesBlock", "loadRules", "toolchainsBlock"]);
  });

  it("loads every bundled prompt in genome/prompts without error", () => {
    const files = readdirSync(PROMPTS_DIR, { recursive: true, encoding: "utf8" })
      .filter((entry) => entry.endsWith(".md"))
      .map((entry) => entry.replace(/\\/g, "/").replace(/\.md$/, ""))
      .sort();

    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      expect(() => promptValues(name)).not.toThrow();
      expect(() => promptPartials(name)).not.toThrow();
    }
  });

  it("inspects bundled questioning/note values and partials and renders nested inclusion", () => {
    expect(promptPartials("questioning/note")).toEqual(["questioning/decide-the-rest"]);
    expect([...promptValues("questioning/note").entries()]).toEqual([
      ["level", "text"],
      ["first", "flag"],
      ["capped", "flag"],
      ["hasCap", "flag"],
      ["cap", "text"],
      ["breadth", "text"],
      ["phases", "text"],
    ]);

    const rendered = formatPrompt("questioning/note", {
      level: "low",
      first: false,
      capped: true,
      hasCap: true,
      cap: "2",
      breadth: "b",
      phases: "all",
    });
    expect(rendered).toContain("What the questions leave open: Decide what is left yourself,");
  });

  it("accepts a directory path or file URL and caches first successful load", () => {
    const dir = makeTempDir();
    const file = writePrompt(dir, "greet", "Hello {{name}}\r\n");

    const byPath = promptLibrary(dir);
    expect(byPath.render("greet", { name: "Ada" })).toBe("Hello Ada");

    // Mutate file on disk; same library retains first successful load.
    writeFileSync(file, "Changed {{name}}\n", "utf8");
    expect(byPath.render("greet", { name: "Ada" })).toBe("Hello Ada");

    // A fresh library using a file URL sees the updated content.
    const byUrl = promptLibrary(pathToFileURL(`${dir}/`));
    expect(byUrl.render("greet", { name: "Ada" })).toBe("Changed Ada");
  });

  it("reports values in first-use order across branches and nested partials, and direct partials with repeats", () => {
    const dir = makeTempDir();
    writePrompt(dir, "leaf", "{{leafVal}} {{#if leafFlag}}ok{{/if}}\n");
    writePrompt(dir, "mid", "{{midVal}} {{> leaf}}\n");
    writePrompt(
      dir,
      "top",
      ["{{first}}", "{{> mid}}", "{{#if gate}}", "{{thenVal}}", "{{else}}", "{{elseVal}}", "{{> leaf}}", "{{/if}}", "{{> mid}}"].join("\n"),
    );

    const lib = promptLibrary(dir);
    expect(lib.partials("top")).toEqual(["mid", "leaf", "mid"]);
    expect([...lib.values("top").entries()]).toEqual([
      ["first", "text"],
      ["midVal", "text"],
      ["leafVal", "text"],
      ["leafFlag", "flag"],
      ["gate", "flag"],
      ["thenVal", "text"],
      ["elseVal", "text"],
    ]);
  });

  it("rejects invalid prompt names and propagates file read errors", () => {
    const dir = makeTempDir();
    const lib = promptLibrary(dir);

    for (const bad of ["", "Upper", "a.md", "/a", "a/", "a//b", "a_b", "-a", "a-"]) {
      expect(() => lib.values(bad)).toThrow(`prompt ${bad}: a prompt is named by its path in its folder, lowercase, without .md`);
    }

    expect(() => lib.values("missing")).toThrow();

    writePrompt(dir, "bad-partial", "before {{> BadName}} after\n");
    expect(() => lib.partials("bad-partial")).toThrow("prompt BadName: a prompt is named by its path in its folder, lowercase, without .md");
    expect(() => lib.values("bad-partial")).toThrow("prompt BadName: a prompt is named by its path in its folder, lowercase, without .md");
  });

  it("reports syntax errors with exact locations and triple-brace precedence", () => {
    const dir = makeTempDir();
    writePrompt(dir, "triple", "{{#each items}}\n{{{raw}}}\n");
    writePrompt(dir, "stray", "line 1\nopen {{ here\n");
    writePrompt(dir, "bad-value", "ok\n{{ 123bad }}\n");
    writePrompt(dir, "bad-flag", "{{#if 9flag}}x{{/if}}\n");
    writePrompt(dir, "bad-block", "ok\n{{#each items}}x{{/each}}\n");
    writePrompt(dir, "bad-else", "ok\n{{else}}\n");
    writePrompt(dir, "double-else", "{{#if a}}\nx\n{{else}}\ny\n{{else}}\nz\n{{/if}}\n");
    writePrompt(dir, "bad-close", "{{/if}}\n");
    writePrompt(dir, "unclosed", "{{#if outer}}\n{{#if inner}}\nhi\n{{/if}}\n");

    const lib = promptLibrary(dir);

    expect(() => lib.values("triple")).toThrow("prompt triple, line 2: three braces - every value goes in as it is, with two");
    expect(() => lib.values("stray")).toThrow("prompt stray, line 2: two braces that open no tag - write \\{{ for them as they are");
    expect(() => lib.values("bad-value")).toThrow("prompt bad-value, line 2: 123bad is not a value's name");
    expect(() => lib.values("bad-flag")).toThrow("prompt bad-flag, line 1: 9flag is not a value's name");
    expect(() => lib.values("bad-block")).toThrow("prompt bad-block, line 2: {{#each items}} - the only block is {{#if name}}");
    expect(() => lib.values("bad-else")).toThrow("prompt bad-else, line 2: {{else}} outside an {{#if}}");
    expect(() => lib.values("double-else")).toThrow("prompt double-else, line 5: {{else}} outside an {{#if}}");
    expect(() => lib.values("bad-close")).toThrow("prompt bad-close, line 1: {{/if}} closes no {{#if}}");
    expect(() => lib.values("unclosed")).toThrow("prompt unclosed: {{#if outer}} is never closed");
  });

  it("reports conflicting value kinds directly and through partials", () => {
    const dir = makeTempDir();
    writePrompt(dir, "direct", "{{x}}\n{{#if x}}yes{{/if}}\n");
    writePrompt(dir, "sub", "{{#if shared}}yes{{/if}}\n");
    writePrompt(dir, "parent", "{{shared}}\n{{> sub}}\n");

    const lib = promptLibrary(dir);
    expect(() => lib.values("direct")).toThrow("prompt direct, line 2: x is used both as a text and as a flag");
    expect(() => lib.values("parent")).toThrow("prompt parent, line 2, through sub: shared is used both as a text and as a flag");
  });

  it("reports recursive inclusions with the entire inclusion chain", () => {
    const dir = makeTempDir();
    writePrompt(dir, "a", "{{> b}}\n");
    writePrompt(dir, "b", "{{> c}}\n");
    writePrompt(dir, "c", "{{> b}}\n");
    writePrompt(dir, "self", "{{> self}}\n");

    const lib = promptLibrary(dir);
    expect(() => lib.values("a")).toThrow("prompt b includes itself: a > b > c > b");
    expect(() => lib.values("self")).toThrow("prompt self includes itself: self > self");
  });
});

describe("format-prompts", () => {
  it("inserts text verbatim without escaping or re-interpreting tags and strips one trailing LF", () => {
    const rendered = formatPrompt("rules/plain-rules", { rules: "<a>&" });
    expect(rendered.endsWith("<a>&\n</plain-rules>")).toBe(true);

    const dir = makeTempDir();
    writePrompt(dir, "literal", "Escaped: \\{{notTag}} and {{val}}\n\n");
    const lib = promptLibrary(dir);
    expect(lib.render("literal", { val: "{{stillLiteral}} & <tag>" })).toBe("Escaped: {{notTag}} and {{stillLiteral}} & <tag>\n");
  });

  it("removes standalone controls and comments and indents or omits standalone partials", () => {
    const dir = makeTempDir();
    writePrompt(dir, "multi", "one\n\ntwo\n");
    writePrompt(dir, "empty", "{{#if show}}shown{{/if}}\n");
    writePrompt(
      dir,
      "host",
      ["{{!-- top comment", "second line --}}", "Start", "  {{> multi}}", "  {{> empty}}", "{{#if flag}}", "Yes", "{{else}}", "No", "{{/if}}", "End", ""].join(
        "\n",
      ),
    );

    const lib = promptLibrary(dir);
    expect(lib.render("host", { show: false, flag: true })).toBe(["Start", "  one", "  ", "  two", "Yes", "End"].join("\n"));
    expect(lib.render("host", { show: true, flag: false })).toBe(["Start", "  one", "  ", "  two", "  shown", "No", "End"].join("\n"));
  });

  it("expands inline partials without indentation and strips one trailing LF", () => {
    const dir = makeTempDir();
    writePrompt(dir, "snippet", "line1\nline2\n");
    writePrompt(dir, "inline", "  Prefix: {{> snippet}} suffix\n");

    const lib = promptLibrary(dir);
    expect(lib.render("inline")).toBe("  Prefix: line1\nline2 suffix");
  });

  it("handles standalone partial at EOF without trailing LF", () => {
    const dir = makeTempDir();
    writePrompt(dir, "part", "a\nb\n");
    writePrompt(dir, "eof", "head\n  {{> part}}");
    const lib = promptLibrary(dir);
    expect(lib.render("eof")).toBe("head\n  a\n  b");
  });

  it("validates missing, mistyped and extra values in order even for unselected branches", () => {
    const dir = makeTempDir();
    writePrompt(dir, "check", "{{#if flag}}yes{{else}}{{unselected}}{{/if}}\n");
    const lib = promptLibrary(dir);

    expect(() => lib.render("check", { extra: "x" })).toThrow("prompt check: no value for {{#if flag}}");
    expect(() => lib.render("check", { flag: true, extra: "x" })).toThrow("prompt check: no value for {{unselected}}");
    expect(() => lib.render("check", { flag: "yes", unselected: "ok" })).toThrow("prompt check: flag is a flag, a boolean - given a string");
    expect(() => lib.render("check", { flag: true, unselected: false })).toThrow("prompt check: unselected is a text, a string - given a boolean");
    expect(() => lib.render("check", { flag: true, unselected: "ok", extra: "nope" })).toThrow("prompt check: given extra, which it does not use");
  });
});
