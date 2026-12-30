import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import * as promptsIndex from "../../src/prompts/index.ts";
import { PROMPTS_DIR, PromptError, formatPrompt, promptLibrary, promptPartials, promptValues } from "../../src/prompts/prompts.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "turri-prompts-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writePrompt(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("prompts entry exports", () => {
  it("exposes exactly the declared runtime exports at src/prompts/index.ts", () => {
    expect(Object.keys(promptsIndex).sort()).toEqual(["PromptError", "formatPrompt", "formatRulesBlock", "loadRules", "ruleFiles", "toolchainsBlock"]);
  });
});

describe("PromptError and PROMPTS_DIR", () => {
  it("resolves PROMPTS_DIR with trailing native separator and preserves Error cause by identity", () => {
    expect(PROMPTS_DIR.endsWith(sep)).toBe(true);
    const cause = new Error("cannot read prompts");
    const err = new PromptError(cause);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(PromptError);
    expect(err.name).toBe("PromptError");
    expect(err.cause).toBe(cause);
    expect(err.message).toBe(
      `turri could not use its prompts in ${PROMPTS_DIR}: cannot read prompts. Check that the core and its prompts match. Rebuild the core (npm run build) or reinstall the package, then restart turri.`,
    );
  });

  it("converts non-Error causes to string while preserving cause identity", () => {
    const err = new PromptError(404);
    expect(err.cause).toBe(404);
    expect(err.message).toContain(`in ${PROMPTS_DIR}: 404.`);
  });
});

describe("inspect-prompts", () => {
  it("reports required text and flag values in first-use order across branches and nested partials", () => {
    const dir = makeTempDir();
    writePrompt(
      dir,
      "main.md",
      ["Hello {{first}}", "{{#if show}}", "  {{> sub/part}}", "{{else}}", "  {{elseOnly}} and {{first}}", "{{/if}}", "{{> sub/part}}", "{{last}}"].join("\n"),
    );
    writePrompt(dir, "sub/part.md", "{{#if nestedFlag}}{{fromPartial}}{{else}}{{otherPartial}}{{/if}}\n");

    const lib = promptLibrary(dir);
    expect([...lib.values("main").entries()]).toEqual([
      ["first", "text"],
      ["show", "flag"],
      ["nestedFlag", "flag"],
      ["fromPartial", "text"],
      ["otherPartial", "text"],
      ["elseOnly", "text"],
      ["last", "text"],
    ]);
    expect(lib.partials("main")).toEqual(["sub/part", "sub/part"]);
  });

  it("freezes markdown sources at creation before first use even after replacing a template and deleting its partial", () => {
    const dir = makeTempDir();
    writePrompt(dir, "greet.md", "Hi {{name}}: {{> part}}\n");
    writePrompt(dir, "part.md", "welcome {{place}}!\n");

    const lib = promptLibrary(dir);

    // Mutate disk before first use
    writePrompt(dir, "greet.md", "CHANGED {{other}}\n");
    unlinkSync(join(dir, "part.md"));

    expect(lib.partials("greet")).toEqual(["part"]);
    expect([...lib.values("greet").entries()]).toEqual([
      ["name", "text"],
      ["place", "text"],
    ]);
    expect(lib.render("greet", { name: "Ada", place: "Oslo" })).toBe("Hi Ada: welcome Oslo!");
  });

  it("accepts a file URL for promptLibrary and ignores non-lowercase .md or invalid filenames", () => {
    const dir = makeTempDir();
    writePrompt(dir, "ok.md", "hello\n");
    writePrompt(dir, "Bad.md", "ignored\n");
    writePrompt(dir, "skip.MD", "ignored\n");
    writePrompt(dir, "notes.txt", "ignored\n");

    const lib = promptLibrary(pathToFileURL(dir));
    expect(lib.render("ok")).toBe("hello");
    expect(() => lib.render("Bad")).toThrow(/a prompt is named by its path/);
  });

  it("propagates filesystem errors unchanged for supplied folders", () => {
    const missing = join(makeTempDir(), "does-not-exist");
    let caught: unknown;
    try {
      promptLibrary(missing);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(PromptError);
    expect((caught as NodeJS.ErrnoException).code).toBe("ENOENT");
  });

  it("reports invalid names, missing templates, syntax errors, kind conflicts and cycles without PromptError wrapping", () => {
    const dir = makeTempDir();
    writePrompt(dir, "conflict-local.md", "{{x}}\n{{#if x}}y{{/if}}\n");
    writePrompt(dir, "conflict-parent.md", "{{x}}\n{{> conflict-child}}\n");
    writePrompt(dir, "conflict-child.md", "line1\n{{#if x}}y{{/if}}\n");
    writePrompt(dir, "cycle-a.md", "{{> cycle-b}}\n");
    writePrompt(dir, "cycle-b.md", "{{> cycle-a}}\n");
    writePrompt(dir, "self.md", "{{> self}}\n");
    writePrompt(dir, "broken.md", "ok\n{{{\n");

    const lib = promptLibrary(dir);

    for (const fn of [() => lib.values("Bad.md"), () => lib.partials("Bad.md"), () => promptValues("Bad.md"), () => promptPartials("Bad.md")]) {
      let err: unknown;
      try {
        fn();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(PromptError);
      expect((err as Error).message).toBe('prompt "Bad.md": a prompt is named by its path in its folder, lowercase, without .md');
    }

    expect(() => lib.values("absent")).toThrow("prompt absent: missing from the prompt snapshot");
    expect(() => promptValues("rules/no-such-rule")).toThrow("prompt rules/no-such-rule: missing from the prompt snapshot");
    expect(() => lib.values("conflict-local")).toThrow("prompt conflict-local, line 2: x is used both as a text and as a flag");
    expect(() => lib.values("conflict-parent")).toThrow("prompt conflict-parent, line 2, through conflict-child: x is used both as a text and as a flag");
    expect(() => lib.values("cycle-a")).toThrow("prompt cycle-a includes itself: cycle-a > cycle-b > cycle-a");
    expect(() => lib.values("self")).toThrow("prompt self includes itself: self > self");
    expect(() => lib.values("broken")).toThrow("prompt broken, line 2: three braces - every value goes in as it is, with two");
  });

  it("wraps bundled startup failure in PromptError when bundled prompts folder is missing", () => {
    const fixture = makeTempDir("turri-prompts-startup-");
    writeFileSync(join(fixture, "package.json"), JSON.stringify({ type: "module" }), "utf8");
    mkdirSync(join(fixture, "src", "prompts"), { recursive: true });
    cpSync(join(process.cwd(), "src", "prompts", "prompts.ts"), join(fixture, "src", "prompts", "prompts.ts"));

    const script = `
      import { pathToFileURL } from "node:url";
      try {
        await import(pathToFileURL(process.argv[1]).href);
        console.log(JSON.stringify({ ok: true }));
      } catch (err) {
        console.log(JSON.stringify({
          ok: false,
          name: err.name,
          message: err.message,
          causeCode: err.cause?.code,
          causeMessage: err.cause?.message,
        }));
      }
    `;
    const out = execFileSync(process.execPath, ["-e", script, join(fixture, "src", "prompts", "prompts.ts")], {
      encoding: "utf8",
    });
    const parsed = JSON.parse(out.trim()) as {
      ok: boolean;
      name: string;
      message: string;
      causeCode: string;
      causeMessage: string;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.name).toBe("PromptError");
    expect(parsed.causeCode).toBe("ENOENT");
    expect(parsed.message).toContain(join(fixture, "genome", "prompts") + sep);
    expect(parsed.message).toContain(parsed.causeMessage);
    expect(parsed.message).toContain("Rebuild the core (npm run build)");
  });

  it("resolves source prompts from genome/prompts and compiled prompts from dist/genome/prompts", () => {
    const fixture = makeTempDir("turri-prompts-build-");
    writeFileSync(join(fixture, "package.json"), JSON.stringify({ type: "module" }), "utf8");
    mkdirSync(join(fixture, "src", "prompts"), { recursive: true });
    mkdirSync(join(fixture, "dist", "prompts"), { recursive: true });
    cpSync(join(process.cwd(), "src", "prompts", "prompts.ts"), join(fixture, "src", "prompts", "prompts.ts"));
    cpSync(join(process.cwd(), "dist", "prompts", "prompts.js"), join(fixture, "dist", "prompts", "prompts.js"));
    writePrompt(fixture, "genome/prompts/fixture/version.md", "checkout\n");
    writePrompt(fixture, "dist/genome/prompts/fixture/version.md", "build\n");

    const script = `
      import { writeFileSync } from "node:fs";
      import { pathToFileURL } from "node:url";
      const srcMod = await import(pathToFileURL(process.argv[1]).href);
      const distMod = await import(pathToFileURL(process.argv[2]).href);
      if (process.argv[3]) writeFileSync(process.argv[3], "edited\\n", "utf8");
      console.log(JSON.stringify({
        srcDir: srcMod.PROMPTS_DIR,
        distDir: distMod.PROMPTS_DIR,
        srcRender: srcMod.formatPrompt("fixture/version"),
        distRender: distMod.formatPrompt("fixture/version"),
      }));
    `;
    const runWithRoot = (root: string, editPath = "") =>
      JSON.parse(
        execFileSync(process.execPath, ["-e", script, join(root, "src", "prompts", "prompts.ts"), join(root, "dist", "prompts", "prompts.js"), editPath], {
          encoding: "utf8",
        }).trim(),
      ) as { srcDir: string; distDir: string; srcRender: string; distRender: string };

    const expectedSrcReal = realpathSync(join(fixture, "genome", "prompts"));
    const expectedDistReal = realpathSync(join(fixture, "dist", "genome", "prompts"));

    const first = runWithRoot(fixture, join(fixture, "genome", "prompts", "fixture", "version.md"));
    expect(first.srcDir.endsWith(sep)).toBe(true);
    expect(first.distDir.endsWith(sep)).toBe(true);
    expect(realpathSync(first.srcDir)).toBe(expectedSrcReal);
    expect(realpathSync(first.distDir)).toBe(expectedDistReal);
    expect(first.srcRender).toBe("checkout");
    expect(first.distRender).toBe("build");

    const second = runWithRoot(fixture);
    expect(realpathSync(second.srcDir)).toBe(expectedSrcReal);
    expect(realpathSync(second.distDir)).toBe(expectedDistReal);
    expect(second.srcRender).toBe("edited");
    expect(second.distRender).toBe("build");

    const aliasParent = makeTempDir("turri-prompts-alias-");
    const aliasRoot = join(aliasParent, "link");
    let linked = false;
    try {
      symlinkSync(fixture, aliasRoot, process.platform === "win32" ? "junction" : "dir");
      linked = true;
    } catch {
      linked = false;
    }
    if (linked) {
      const viaAlias = runWithRoot(aliasRoot);
      expect(viaAlias.srcDir.endsWith(sep)).toBe(true);
      expect(viaAlias.distDir.endsWith(sep)).toBe(true);
      expect(realpathSync(viaAlias.srcDir)).toBe(expectedSrcReal);
      expect(realpathSync(viaAlias.distDir)).toBe(expectedDistReal);
      expect(viaAlias.srcRender).toBe("edited");
      expect(viaAlias.distRender).toBe("build");
    }
  });

  it("parses and inspects every bundled template in genome/prompts", () => {
    const collectMd = (dir: string, prefix: string): string[] => {
      const names: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          names.push(...collectMd(full, prefix ? `${prefix}/${entry.name}` : entry.name));
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          const stem = entry.name.slice(0, -3);
          names.push(prefix ? `${prefix}/${stem}` : stem);
        }
      }
      return names;
    };

    const allNames = collectMd(PROMPTS_DIR, "");
    expect(allNames.length).toBeGreaterThan(100);
    for (const name of allNames) {
      expect(() => promptValues(name)).not.toThrow();
      expect(() => promptPartials(name)).not.toThrow();
    }
  });

  it("requires both on and agentTesting flags for bundled chat/conformance-switch", () => {
    expect([...promptValues("chat/conformance-switch").entries()]).toEqual([
      ["on", "flag"],
      ["agentTesting", "flag"],
    ]);
    const agentOn = formatPrompt("chat/conformance-switch", { on: true, agentTesting: true });
    expect(agentOn).toContain("They are on here (conformance-tests: true)");
    expect(agentOn).toContain("Write test reqs before scenarios. Agents run the suites without testing scripts.");
    expect(agentOn).not.toContain("implement-conformance-testing-script");

    const scriptOn = formatPrompt("chat/conformance-switch", { on: true, agentTesting: false });
    expect(scriptOn).toContain("implement-conformance-testing-script");
    expect(scriptOn).not.toContain("Write test reqs before scenarios.");

    const off = formatPrompt("chat/conformance-switch", { on: false, agentTesting: false });
    expect(off).toContain("They are off here");
    expect(off).not.toContain("implement-conformance-testing-script");
  });
});

describe("format-prompts", () => {
  it("renders unescaped text, escaped braces, standalone controls/comments and indented partials", () => {
    const dir = makeTempDir();
    writePrompt(
      dir,
      "doc.md",
      [
        "{{!-- header comment",
        "multiline --}}",
        "Raw: {{val}} and literal \\{{notATag}}",
        "{{#if show}}",
        "  {{> body}}",
        "{{/if}}",
        "  {{> empty}}",
        "End",
        "",
      ].join("\r\n"),
    );
    writePrompt(dir, "body.md", "line 1: {{val}}\nline 2\n");
    writePrompt(dir, "empty.md", "\n");

    const lib = promptLibrary(dir);
    expect(lib.render("doc", { val: "<a>&{{x}}", show: true })).toBe(
      ["Raw: <a>&{{x}} and literal {{notATag}}", "  line 1: <a>&{{x}}", "  line 2", "End"].join("\n"),
    );
    expect(lib.render("doc", { val: "v", show: false })).toBe(["Raw: v and literal {{notATag}}", "End"].join("\n"));
  });

  it("removes only one trailing LF from partial expansions and final output", () => {
    const dir = makeTempDir();
    writePrompt(dir, "a.md", "x\n\n");
    const lib = promptLibrary(dir);
    expect(lib.render("a")).toBe("x\n");
  });

  it("validates missing, mistyped and unused values in first-use order even for unselected branches", () => {
    const dir = makeTempDir();
    writePrompt(dir, "t.md", "{{#if flag}}{{a}}{{else}}{{b}}{{/if}}");
    const lib = promptLibrary(dir);

    expect(() => lib.render("t", { extra: "nope" })).toThrow("prompt t: no value for {{#if flag}}");
    expect(() => lib.render("t", { flag: "yes", extra: "nope" })).toThrow("prompt t: flag is a flag, a boolean - given a string");
    expect(() => lib.render("t", { flag: true, a: "ok" })).toThrow("prompt t: no value for {{b}}");
    expect(() => lib.render("t", { flag: true, a: "ok", b: false })).toThrow("prompt t: b is a text, a string - given a boolean");
    expect(() => lib.render("t", { flag: true, a: "ok", b: "ok", extra: "nope" })).toThrow("prompt t: given extra, which it does not use");
  });

  it("reports syntax errors with accurate line numbers and precedence", () => {
    const dir = makeTempDir();
    writePrompt(dir, "triple.md", "{{unclosed\n{{{x}}}\n");
    writePrompt(dir, "unmatched.md", "ok\nhello {{world\n");
    writePrompt(dir, "bad-var.md", "{{123}}\n");
    writePrompt(dir, "bad-block.md", "{{#each items}}{{/each}}\n");
    writePrompt(dir, "bad-else.md", "{{else}}\n");
    writePrompt(dir, "double-else.md", "{{#if a}}x{{else}}y{{else}}z{{/if}}\n");
    writePrompt(dir, "bad-close.md", "{{/if}}\n");
    writePrompt(dir, "unclosed-if.md", "{{#if a}}hello\n");

    const lib = promptLibrary(dir);
    expect(() => lib.render("triple")).toThrow("prompt triple, line 2: three braces - every value goes in as it is, with two");
    expect(() => lib.render("unmatched")).toThrow("prompt unmatched, line 2: two braces that open no tag - write \\{{ for them as they are");
    expect(() => lib.render("bad-var")).toThrow("prompt bad-var, line 1: 123 is not a value's name");
    expect(() => lib.render("bad-block")).toThrow("prompt bad-block, line 1: {{#each items}} - the only block is {{#if name}}");
    expect(() => lib.render("bad-else")).toThrow("prompt bad-else, line 1: {{else}} outside an {{#if}}");
    expect(() => lib.render("double-else")).toThrow("prompt double-else, line 1: {{else}} outside an {{#if}}");
    expect(() => lib.render("bad-close")).toThrow("prompt bad-close, line 1: {{/if}} closes no {{#if}}");
    expect(() => lib.render("unclosed-if")).toThrow("prompt unclosed-if: {{#if a}} is never closed");
  });

  it("wraps bundled formatPrompt errors in PromptError while supplied library propagates raw Error", () => {
    let caught: unknown;
    try {
      formatPrompt("rules/plain-rules", { rules: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PromptError);
    const promptErr = caught as PromptError;
    expect(promptErr.cause).toBeInstanceOf(Error);
    expect(promptErr.cause).not.toBeInstanceOf(PromptError);
    expect((promptErr.cause as Error).message).toBe("prompt rules/plain-rules: rules is a text, a string - given a boolean");
    expect(promptErr.message).toContain(PROMPTS_DIR);
    expect(promptErr.message).toContain((promptErr.cause as Error).message);

    // Supplied library does NOT wrap
    const dir = makeTempDir();
    writePrompt(dir, "x.md", "{{v}}\n");
    const lib = promptLibrary(dir);
    let suppliedErr: unknown;
    try {
      lib.render("x", { v: true });
    } catch (err) {
      suppliedErr = err;
    }
    expect(suppliedErr).toBeInstanceOf(Error);
    expect(suppliedErr).not.toBeInstanceOf(PromptError);
    expect((suppliedErr as Error).message).toBe("prompt x: v is a text, a string - given a boolean");
  });

  it("renders bundled questioning/note with nested partial and rules/plain-rules with raw text", () => {
    const note = formatPrompt("questioning/note", {
      level: "low",
      first: false,
      capped: true,
      hasCap: true,
      cap: "2",
      breadth: "b",
      phases: "all",
    });
    expect(note).toContain("What the questions leave open: Decide what is left yourself,");

    const rules = formatPrompt("rules/plain-rules", { rules: "<a>&" });
    expect(rules.endsWith("<a>&\n</plain-rules>")).toBe(true);
  });
});
