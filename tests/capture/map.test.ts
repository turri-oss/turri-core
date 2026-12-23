import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountedFor, mapCodebase, mapSummary, mapText, SLICE_LINES, type CodeMap } from "../../src/capture/map.ts";
import { writeBase } from "../../src/capture/capture.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "turri-map-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function files(tree: Record<string, string>): void {
  for (const [path, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

const fileOf = (map: CodeMap, path: string) => map.files.find((file) => file.path === path)!;

/** So many lines of Python, a function each. */
const pythonLines = (lines: number, name: string) => Array.from({ length: lines / 2 }, (_, at) => `def ${name}_${at}():\n    return ${at}\n`).join("");

describe("the map of a codebase", () => {
  it("seeds the actual development tools, private helpers and test setup without carrying the product or its tests", async () => {
    const tools = {
      "eslint.config.mjs": "export default [];\n",
      "vitest.config.ts": 'export default { test: { setupFiles: ["./tests/support/setup.ts"] } };\n',
      "tests/support/setup.ts": 'import "../../src/app.ts";\n',
      "scripts/complexity.ts": 'import "./measure.ts";\nimport "../src/app.ts";\n',
      "scripts/measure.ts": "export const limit = 15;\n",
      "scripts/build.mjs": 'throw new Error("never run during capture");\n',
    };
    files({
      ...tools,
      "package.json": JSON.stringify({ scripts: { build: "node scripts/build.mjs", "complexity:check": "node ./scripts/complexity.ts --check" } }),
      "src/app.ts": "export const value = 42;\n",
      "tests/app.test.ts": 'test("app", () => {});\n',
    });
    const plain = join(dir, "plain");
    mkdirSync(plain);
    const map = await mapCodebase(dir, [plain]);
    expect(map.order).toEqual(["src/app.ts"]);
    expect(map.lines.infrastructure).toBe(7);
    expect(mapSummary(map)).toContain("scripts/complexity.ts");
    writeBase(dir, plain, map);
    const base = join(plain, "base");
    for (const [path, text] of Object.entries(tools)) {
      expect(fileOf(map, path)?.kind).toBe("infrastructure");
      expect(readFileSync(join(base, path), "utf8")).toBe(text);
    }
    expect(existsSync(join(base, "src"))).toBe(false);
    expect(existsSync(join(base, "tests", "app.test.ts"))).toBe(false);
    writeFileSync(join(dir, "package.json"), "{}");
    writeBase(dir, plain, await mapCodebase(dir, [plain]));
    expect(existsSync(join(base, "scripts"))).toBe(false);
  });

  it("keeps package entry points, shared helpers and unrelated scripts in the work to regenerate", async () => {
    files({
      "pkg/package.json": JSON.stringify({ bin: { cli: "./scripts/cli.js" }, scripts: { check: "node scripts/check.js && node scripts/cli.js" } }),
      "pkg/scripts/cli.js": 'import "./shared.js";\n',
      "pkg/scripts/check.js": 'import "./shared.js";\n',
      "pkg/scripts/shared.js": 'import "./nested.js";\n',
      "pkg/scripts/nested.js": "export const a = 1;\n",
      "pkg/scripts/product.js": "export const b = 1;\n",
      "pkg/src/app.config.ts": "export const config = {};\n",
      "other/package.json": "{bad json",
      "other/scripts/check.js": "export const c = 1;\n",
    });
    const map = await mapCodebase(dir);
    expect(map.files.filter((file) => file.kind === "infrastructure").map((file) => file.path)).toEqual(["pkg/scripts/check.js"]);
    expect(map.order).toHaveLength(6);
  });

  it("sorts files into code, tests and the rest - a file named like a test with no test in it is code", async () => {
    files({
      "src/app.py": "def run():\n    return 1\n",
      "src/test_plain_file.py": "class TestPlainFileParser:\n    def parse(self):\n        return 2\n",
      "src/test_helpers.py": "import pytest\n\ndef test_it():\n    assert True\n",
      "tests/test_app.py": "from src.app import run\n\ndef test_run():\n    assert run() == 1\n",
      "README.md": "# app\n",
      "prompts/greet.md": "Say hello.\n",
    });
    const map = await mapCodebase(dir);
    expect(Object.fromEntries(map.files.map((file) => [file.path, file.kind]))).toEqual({
      "README.md": "other",
      "prompts/greet.md": "other",
      "src/app.py": "code",
      "src/test_helpers.py": "test",
      "src/test_plain_file.py": "code",
      "tests/test_app.py": "test",
    });
    expect(map.lines).toEqual({ code: 5, test: 8, infrastructure: 0, other: 2 });
    expect(fileOf(map, "src/app.py").tests).toEqual(["tests/test_app.py"]);
  });

  it("lists each definition with its lines and header - members under their container, nothing inside a function", async () => {
    files({
      "src/greet.py":
        "import functools\n\n\n@functools.cache\ndef greet(name: str, *, loud=False) -> str:\n    def inner():\n        return name\n    return inner()\n\n\nclass Greeter(Base):\n    def hello(self, who):\n        return who\n",
      "src/greet.ts":
        "export function shout(text: string): string {\n  return text.toUpperCase();\n}\n\nexport const whisper = (text: string) => text.toLowerCase();\n\nexport class Speaker {\n  say(line: string) {\n    return line;\n  }\n}\n\nexport interface Line {\n  text: string;\n}\n",
    });
    const map = await mapCodebase(dir);
    expect(fileOf(map, "src/greet.py").definitions).toEqual([
      { name: "greet", kind: "function", start: 4, end: 8, signature: "def greet(name: str, *, loud=False) -> str" },
      { name: "Greeter", kind: "class", start: 11, end: 13, signature: "class Greeter(Base)" },
      { name: "Greeter.hello", kind: "method", start: 12, end: 13, signature: "def hello(self, who)" },
    ]);
    expect(fileOf(map, "src/greet.ts").definitions?.map(({ name, kind, start, end, signature }) => `${start}-${end} ${kind} ${name}: ${signature}`)).toEqual([
      "1-3 function shout: function shout(text: string): string",
      "5-5 function whisper: whisper = (text: string)",
      "7-11 class Speaker: class Speaker",
      "8-10 method Speaker.say: say(line: string)",
      "13-15 interface Line: interface Line",
    ]);
  });

  it("links files by what they import, resolved as the language does - not by a name another file shares, nor a library's", async () => {
    files({
      "src/graph.ts": "export function walk() {}\n",
      "src/plain/graph.ts": "export function walk() {}\n",
      "src/plain/cycles.ts": 'import { walk } from "./graph.ts";\n\nexport function cycles(project: string) {\n  return walk(project.length);\n}\n',
      "src/project.ts": "export const name = 1;\n",
      "pkg/__init__.py": "from pkg import loaders, main\n",
      "pkg/loaders.py": "def load():\n    return 1\n",
      "pkg/main.py": "from pkg import loaders\nfrom yaml import load\n\n\ndef run():\n    return loaders.load()\n",
    });
    const map = await mapCodebase(dir);
    expect(fileOf(map, "src/plain/cycles.ts").uses).toEqual(["src/plain/graph.ts"]);
    expect(fileOf(map, "pkg/main.py").uses).toEqual(["pkg/loaders.py"]);
    expect(fileOf(map, "pkg/__init__.py").uses).toEqual(["pkg/loaders.py", "pkg/main.py"]);
    expect(fileOf(map, "pkg/loaders.py").usedBy).toEqual(["pkg/__init__.py", "pkg/main.py"]);
  });

  it("links by name in a language whose files use what they do not import", async () => {
    files({
      "store/open.go": "package store\n\nfunc Open(path string) error {\n\treturn nil\n}\n",
      "store/use.go": 'package store\n\nfunc Use() error {\n\treturn Open("db")\n}\n',
    });
    const map = await mapCodebase(dir);
    expect(fileOf(map, "store/use.go").uses).toEqual(["store/open.go"]);
    expect(map.order).toEqual(["store/open.go", "store/use.go"]);
  });

  it("links a variable's method to members only and ignores local and widely shared names", async () => {
    files({
      "Caller.java": "class Caller { void local() {} void callIt() { item.reserve(); local(); shared(); } }\n",
      "Stock.java": "class Stock { void reserve() {} void shared() {} }\n",
      "Other.java": "class Other { void local() {} void shared() {} }\n",
      "a.go": "package a\nfunc reserve() {}\nfunc shared() {}\n",
      "b.go": "package b\nfunc shared() {}\n",
    });
    const map = await mapCodebase(dir);
    expect(fileOf(map, "Caller.java").uses).toEqual(["Stock.java"]);
    expect(fileOf(map, "Stock.java").usedBy).toEqual(["Caller.java"]);
  });

  it("combines imported and uniquely named tests once, ignoring common and ambiguous stems", async () => {
    files({
      "lib/widget.ts": "export function widget() {}\n",
      "lib/index.ts": "export {};\n",
      "lib/view.ts": "export {};\n",
      "ui/view.ts": "export {};\n",
      "tests/widget.test.ts": 'import "../lib/widget";\n',
      "tests/test_widget.kt": "fun check() {}\n",
      "tests/index.test.ts": 'import "../lib/view";\n',
      "tests/view.test.ts": "export {};\n",
    });
    const map = await mapCodebase(dir);
    expect(fileOf(map, "lib/widget.ts").tests).toEqual(["tests/test_widget.kt", "tests/widget.test.ts"]);
    expect(fileOf(map, "lib/index.ts").tests).toEqual([]);
    expect(fileOf(map, "lib/view.ts").tests).toEqual(["tests/index.test.ts"]);
    expect(fileOf(map, "ui/view.ts").tests).toEqual([]);
    expect(fileOf(map, "tests/test_widget.kt")).not.toHaveProperty("parsed");
    expect(fileOf(map, "tests/widget.test.ts")).not.toHaveProperty("definitions");
  });

  it("parses up to the average line limit and counts skipped code but excludes the capture folder", async () => {
    files({ "edge.js": "//".padEnd(299) + "\n", "bundle.js": "//".padEnd(300) + "\n", "plain/skip.js": "ignored();\n" });
    const map = await mapCodebase(dir, [join(dir, "plain")]);
    expect(map.lines.code).toBe(2);
    expect(map.order).toEqual(["edge.js", "bundle.js"]);
    expect(fileOf(map, "edge.js").parsed).toBe("ok");
    expect(fileOf(map, "bundle.js")).toMatchObject({ language: "javascript", parsed: "no", why: "too large or minified", uses: [] });
  });

  it("orders the code so each file comes after the files it uses, and cuts it into slices for writers - never into modules", async () => {
    files({
      "app/cli.py": `from app import core\n\n${pythonLines(100, "cli")}`,
      "app/core.py": `from app import base\n\n${pythonLines(300, "core")}`,
      "app/base.py": pythonLines(SLICE_LINES - 100, "base"),
    });
    const map = await mapCodebase(dir);
    expect(map.order).toEqual(["app/base.py", "app/core.py", "app/cli.py"]);
    // Cut at file boundaries: the next file would take the slice well past its size.
    expect(map.slices.map((slice) => slice.files)).toEqual([["app/base.py"], ["app/core.py", "app/cli.py"]]);
    const summary = mapSummary(map);
    expect(summary).toContain("- slice 1, ~900 lines: app/base.py (900)");
    expect(summary).toContain("- slice 2, ~404 lines: app/core.py (302), app/cli.py (102)");
    // How many modules and functional specs capture it is the agent's to judge: the map says nothing of it.
    expect(summary).not.toMatch(/budget|module|functional spec/i);
  });

  it("keeps files that use each other in a loop together, and says so", async () => {
    files({
      "app/a.py": "from app import b\n\ndef one():\n    return b.two()\n",
      "app/b.py": "from app import a\n\ndef two():\n    return 2\n",
      "app/c.py": "from app import a\n\ndef three():\n    return a.one()\n",
    });
    const map = await mapCodebase(dir);
    expect(map.loops.map((loop) => loop.files.sort())).toEqual([["app/a.py", "app/b.py"]]);
    expect(map.order.at(-1)).toBe("app/c.py");
    expect(map.knot).toBeUndefined();
    expect(mapSummary(map)).toContain("Files that use each other in a loop");
  });

  it("reads around a syntax error, and lists code no grammar reads after the files of its folder", async () => {
    files({
      "src/broken.py": "def before():\n    return 1\n\ndef half(:\n    pass\n\ndef after():\n    return 2\n",
      "src/main.py": "def main():\n    return 0\n",
      "src/util.kt": "fun util() = 1\n",
    });
    const map = await mapCodebase(dir);
    const broken = fileOf(map, "src/broken.py");
    expect(broken.parsed).toBe("errors");
    expect(broken.errors?.length).toBeGreaterThan(0);
    expect(broken.definitions?.map((definition) => definition.name)).toEqual(expect.arrayContaining(["before", "after"]));
    expect(fileOf(map, "src/util.kt")).toMatchObject({ kind: "code", parsed: "no", why: "no grammar for its language" });
    expect(map.order.at(-1)).toBe("src/util.kt");
    expect(mapSummary(map)).toContain("Not parsed - read these yourself or have a sub-agent read them: src/util.kt (no grammar for its language).");
    expect(mapText(map)).toContain("### src/broken.py - 8 lines, python, could not parse lines");
  });

  it("says how much of the code a text names, by path and line - a writer's copy's paths too - and which definitions it leaves", async () => {
    files({ "src/greet.py": "def hello():\n    return 1\n\n\ndef bye():\n    return 2\n", "src/notes.go": `package notes\n\n${"// a\n".repeat(10)}` });
    const map = await mapCodebase(dir);
    expect(accountedFor("greet/hello: src/greet.py:1-2", map)).toEqual({
      lines: 2,
      total: 18,
      missing: ["src/greet.py: bye (5-6)", "src/notes.go: lines 1-12"],
      more: 0,
    });
    const copied = accountedFor(`a: /tmp/turri-subagent/x/code/src/greet.py:5-6, ${join(dir, "src", "notes.go")}`, map);
    expect(copied.missing).toEqual(["src/greet.py: hello (1-2)"]);
    // A writer's copy on Windows, as its agent was shown it.
    expect(accountedFor("greet/hello: C:\\Users\\me\\AppData\\Local\\Temp\\x\\code\\src\\greet.py:1-2", map).lines).toBe(2);
  });
});
