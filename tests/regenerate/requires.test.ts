import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyBaseCode, newlyBased, resolveBaseChain } from "../../src/project/requires.ts";
import { recordHistory } from "../../src/project/lineage.ts";
import { readRecord, writeCodeRecord } from "../../src/project/records.ts";
import { getFrids, getInheritedFunctionalSpecs, getSpecificationItems } from "../../src/plain/spec.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { resolveTemplateDirs } from "../../src/project/paths.ts";

let dir: string;
let build: string;

const spec = (base?: string) =>
  `${base ? `---\nbase:\n  - ${base}\n---\n\n` : ""}***implementation reqs***\n\n- A requirement.\n\n***functional specs***\n\n# do-the-thing\nDo the thing.\n`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "turri-requires-"));
  build = join(dir, "build");
  // bottom -> top: base <- middle <- top
  writeFileSync(join(dir, "base.plain"), spec());
  writeFileSync(join(dir, "middle.plain"), spec("base"));
  writeFileSync(join(dir, "top.plain"), spec("middle"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveBaseChain", () => {
  it("returns the chain bottom first", () => {
    const chain = resolveBaseChain(join(dir, "top.plain"), [], build);
    expect(chain.map((e) => e.moduleName)).toEqual(["base", "middle", "top"]);
  });

  it("says whose code each module is built on top of", () => {
    const chain = resolveBaseChain(join(dir, "top.plain"), [], build);
    expect(chain.map((e) => e.base)).toEqual([null, "base", "middle"]);
  });

  it("gives each module its own build directory", () => {
    const chain = resolveBaseChain(join(dir, "top.plain"), [], build);
    expect(chain.map((e) => e.buildDir)).toEqual([
      join(build, "base", "code"),
      join(build, "middle", "code"),
      join(build, "top", "code"),
    ]);
  });

  it("is just the module itself when nothing is required", () => {
    expect(resolveBaseChain(join(dir, "base.plain"), [], build).map((e) => e.moduleName)).toEqual(["base"]);
  });

  it("reports a required module that does not exist", () => {
    writeFileSync(join(dir, "orphan.plain"), spec("missing"));
    // The parser resolves requires itself, so it rejects this before the chain walk does.
    expect(() => resolveBaseChain(join(dir, "orphan.plain"), [], build)).toThrow(
      "Module does not exist (missing).",
    );
  });
});

describe("copyBaseCode", () => {
  it("copies the required module's codebase into the new build", () => {
    const from = join(build, "base");
    const to = join(build, "middle");
    mkdirSync(join(from, "pkg"), { recursive: true });
    writeFileSync(join(from, "app.py"), "print('base')");
    writeFileSync(join(from, "pkg", "helper.py"), "x = 1");

    const copied = copyBaseCode(from, to, "middle", "base");

    expect(copied.sort()).toEqual(["app.py", "pkg/helper.py"]);
    expect(readFileSync(join(to, "app.py"), "utf8")).toBe("print('base')");
  });

  it("carries the notes up with what they are about - the code's with the code, the conformance tests' with the tests - never one into the other", () => {
    const from = join(build, "base", "code");
    const to = join(build, "middle", "code");
    mkdirSync(from, { recursive: true });
    mkdirSync(join(build, "base", "tests"), { recursive: true });
    writeFileSync(join(from, "app.py"), "print('base')");
    writeFileSync(join(from, ".turri-notes.md"), "# Working notes\n\n## Where things are\n\n- the code is in app.py\n");
    writeFileSync(join(build, "base", "tests", "test_app.py"), "# conformance\n");
    writeFileSync(join(build, "base", "tests", ".turri-notes.md"), "# Working notes\n\n## Where things are\n\n- the black-box tests are in test_app.py\n");

    copyBaseCode(from, to, "middle", "base");

    expect(readFileSync(join(to, ".turri-notes.md"), "utf8")).toContain("the code is in app.py");
    expect(readFileSync(join(to, ".turri-notes.md"), "utf8")).not.toContain("black-box");
    expect(readFileSync(join(build, "middle", "tests", ".turri-notes.md"), "utf8")).toContain("the black-box tests are in test_app.py");
  });

  it("does not carry the record across as the new module's own, which would claim the new build is finished", () => {
    const from = join(build, "base");
    const to = join(build, "middle");
    mkdirSync(from, { recursive: true });
    writeFileSync(join(from, "app.py"), "print('base')");
    writeCodeRecord(from, plainFileParser("base.plain", resolveTemplateDirs(join(dir, "base.plain")))[1]);

    copyBaseCode(from, to, "middle", "base");

    expect(readRecord(to)!["functional specs"]).toBeUndefined();
  });

  it("copies nothing when the required build does not exist", () => {
    expect(copyBaseCode(join(build, "nope"), join(build, "middle"), "middle", "base")).toEqual([]);
  });
});

describe("the parser's two inheritance rules", () => {
  it("base: a module inherits every base module's functional specs, transitively, bottom first", () => {
    writeFileSync(join(dir, "base.plain"), spec().replace("# do-the-thing\nDo the thing.", "# base-one\nBase one.\n\n# base-two\nBase two."));
    writeFileSync(join(dir, "middle.plain"), spec("base").replace("# do-the-thing\nDo the thing.", "# middle-one\nMiddle one."));
    const [, tree] = plainFileParser("top.plain", resolveTemplateDirs(join(dir, "top.plain")));

    expect(getInheritedFunctionalSpecs(tree).map((s) => `${s.module}:${s.funcId}: ${s.spec}`)).toEqual([
      "base:base-one: Base one.",
      "base:base-two: Base two.",
      "middle:middle-one: Middle one.",
    ]);
    // Its own are its own, by their func-ids.
    expect([...getFrids(tree)]).toEqual(["do-the-thing"]);
  });

  it("counts an ancestor once when base lists it as well", () => {
    writeFileSync(join(dir, "top.plain"), spec().replace("***implementation reqs***", "---\nbase:\n  - base\n  - middle\n---\n\n***implementation reqs***"));
    const [, tree] = plainFileParser("top.plain", resolveTemplateDirs(join(dir, "top.plain")));
    expect(getInheritedFunctionalSpecs(tree).map((s) => s.module)).toEqual(["base", "middle"]);
  });

  it("imports: a module inherits the imported module's definitions, implementation reqs and test reqs", () => {
    writeFileSync(
      join(dir, "shared.plain"),
      "***definitions***\n\n- :Thing: is a thing.\n\n***implementation reqs***\n\n- Shared req.\n\n***test reqs***\n\n- Shared test req.\n",
    );
    writeFileSync(join(dir, "user.plain"), "---\nimports:\n  - shared\n---\n\n***implementation reqs***\n\n- Own req.\n\n***functional specs***\n\n# use-thing\nUse :Thing:.\n");
    const [, tree] = plainFileParser("user.plain", resolveTemplateDirs(join(dir, "user.plain")));
    const md = (heading: string) => (getSpecificationItems(tree, heading) ?? []).map((item) => item.markdown);

    expect(md("definitions")).toContain("- :Thing: is a thing.");
    expect(md("implementation reqs")).toEqual(expect.arrayContaining(["- Shared req.", "- Own req."]));
    expect(md("test reqs")).toContain("- Shared test req.");
    expect(getInheritedFunctionalSpecs(tree)).toEqual([]);
  });
});

describe("the tree, when code is copied up the chain", () => {
  it("comes with the code as the new module's inheritance - and the new module has built nothing of its own", () => {
    const from = join(dir, "plain_modules", "base", "code");
    const middle = join(dir, "plain_modules", "middle", "code");
    const top = join(dir, "plain_modules", "top", "code");
    const baseTree = plainFileParser("base.plain", resolveTemplateDirs(join(dir, "base.plain")))[1];
    mkdirSync(from, { recursive: true });
    writeFileSync(join(from, "app.py"), "print('base')\n");
    writeCodeRecord(from, baseTree);

    copyBaseCode(from, middle, "middle", "base");
    const carried = readRecord(middle)!;
    expect(carried["functional specs"]).toBeUndefined();
    expect(carried["base functional specs"]).toEqual([{ id: "do-the-thing", markdown: "Do the thing.", linked_resources: [], module: "base" }]);

    // And on up: what middle inherits and what it built, in the order the code was built.
    const middleTree = plainFileParser("middle.plain", resolveTemplateDirs(join(dir, "middle.plain")))[1];
    writeCodeRecord(middle, { ...readRecord(middle)!, "functional specs": middleTree["functional specs"] });
    recordHistory(middle, "built middle:do-the-thing");
    copyBaseCode(middle, top, "top", "middle");
    expect((readRecord(top)!["base functional specs"] as Array<{ module: string; id: string }>).map((s) => `${s.module}:${s.id}`)).toEqual([
      "base:do-the-thing",
      "middle:do-the-thing",
    ]);
    // Nothing of top's own is built yet.
    expect(readRecord(top)!["functional specs"]).toBeUndefined();
  });
});

describe("the conformance tests, when code is copied up the chain", () => {
  it("come with the code, into the new module's tests directory", () => {
    const from = join(build, "base", "code");
    const to = join(build, "middle", "code");
    mkdirSync(from, { recursive: true });
    writeFileSync(join(from, "app.py"), "print('base')");
    mkdirSync(join(build, "base", "tests", "auth"), { recursive: true });
    writeFileSync(join(build, "base", "tests", "auth", "test_login.py"), "def test_login(): pass\n");

    copyBaseCode(from, to, "middle", "base");

    expect(readFileSync(join(build, "middle", "tests", "auth", "test_login.py"), "utf8")).toBe("def test_login(): pass\n");
    // The code folder holds only code.
    expect(existsSync(join(to, "tests"))).toBe(false);
  });
});

describe("a module required that the code was not built on", () => {
  const thing = { id: "do-the-thing", markdown: "Do the thing.", linked_resources: [] };
  /** Code in a module's build, and what it was built from. */
  const built = (module: string, tree: object) => {
    const code = join(build, module, "code");
    mkdirSync(code, { recursive: true });
    writeFileSync(join(code, "app.py"), `# ${module}\n`);
    writeCodeRecord(code, tree as never);
    recordHistory(code, `built ${module}`);
  };

  it("is nothing while every built module was built on the whole chain below it", () => {
    built("base", { "functional specs": [thing] });
    built("middle", { "base functional specs": [{ ...thing, module: "base" }], "functional specs": [thing] });
    expect(newlyBased(resolveBaseChain(join(dir, "middle.plain"), [], build))).toBeUndefined();
  });

  it("is a module below that nothing is built of - the specs split into a new module - with the built ones above to start again", () => {
    // middle was built on its own; now it requires base, which is new.
    built("middle", { "functional specs": [thing] });
    const chain = resolveBaseChain(join(dir, "top.plain"), [], build);
    const fresh = newlyBased(chain)!;
    expect(fresh.modules).toEqual(["base"]);
    expect(fresh.rebuild.map((entry) => entry.moduleName)).toEqual(["middle"]);
  });

  it("is a built module the record does not list as inherited", () => {
    built("base", { "functional specs": [thing] });
    built("middle", { "base functional specs": [{ id: "other", markdown: "Other.", module: "elsewhere" }], "functional specs": [thing] });
    expect(newlyBased(resolveBaseChain(join(dir, "middle.plain"), [], build))?.modules).toEqual(["base"]);
  });
});
