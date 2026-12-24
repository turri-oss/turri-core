import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidLiquidVariableName, PlainSyntaxError } from "../../src/plain/errors.ts";
import { getLoadedTemplates, liquidErrorMessage } from "../../src/plain/files.ts";
import { createEnvironment, renderPlainSource } from "../../src/plain/liquid.ts";
import { CONFORMANCE_TESTS, FUNCTIONAL_REQUIREMENTS, getFunctionalSpecs } from "../../src/plain/memento.ts";
import { plainFileParser } from "../../src/plain/parser.ts";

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

describe("plain:expand-source", () => {
  it("expands nested includes with arguments, indentation, and code_variable placeholders", () => {
    const dir = makeTempDir("plain-liquid-");
    mkdirSync(join(dir, "nested"));
    writeFileSync(join(dir, "nested", "inner.txt"), "Visit {{ city | code_variable }}\nLine 2");
    writeFileSync(join(dir, "outer.txt"), "{% include 'nested/inner.txt', city: 'Oslo' %}");
    const appPath = join(dir, "app.plain");
    writeFileSync(appPath, ["***implementation reqs***", "- Use Node.", "", "***functional specs***", "# go", "  {% include 'outer.txt' %}"].join("\n"));

    const [, loaded] = getLoadedTemplates([dir], "{% include 'outer.txt' %}");
    expect(Object.keys(loaded).sort()).toEqual(["nested/inner.txt", "outer.txt"]);

    const [, tree] = plainFileParser(appPath, [dir]);
    const spec = getFunctionalSpecs(tree)[0]!;
    expect(spec.markdown).toBe("Visit {{ city }}\nLine 2");
    expect(spec.code_variables).toEqual([{ name: "city", value: "Oslo" }]);
    expect(tree[FUNCTIONAL_REQUIREMENTS]).toHaveLength(1);
  });

  it("uses innermost include first named argument for code_variable and ignores explicit filter arguments", () => {
    const dir = makeTempDir("plain-liquid-code-var-");
    const appPath = join(dir, "app.plain");
    const includeExpr = `{% include 'line.txt', word: "hello", city: "Oslo" %}`;
    writeFileSync(appPath, ["***implementation reqs***", "- Use Node.", "", "***functional specs***", "# go", includeExpr].join("\n"));

    for (const template of [`{{ city | code_variable }}`, `{{ city | code_variable: "alias" }}`, `{{ city | code_variable: "123bad" }}`]) {
      writeFileSync(join(dir, "line.txt"), template);

      const [expanded, loaded] = getLoadedTemplates([dir], includeExpr);
      expect(expanded).toBe("Oslo");
      expect(loaded).toEqual({ "line.txt": template });

      const [, tree] = plainFileParser(appPath, [dir]);
      const spec = getFunctionalSpecs(tree)[0]!;
      expect(spec.markdown).toBe("{{ word }}");
      expect(spec.code_variables).toEqual([{ name: "word", value: "Oslo" }]);
    }
  });

  it("retains code_variable placeholder and value in scenarios even with ignored filter argument", () => {
    const dir = makeTempDir("plain-liquid-scenario-");
    const testsDir = join(dir, "tests", "app");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(dir, "line.txt"), `Expect {{ city | code_variable: "123bad" }}`);
    const appPath = join(dir, "app.plain");
    writeFileSync(appPath, "***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\nHello.");
    writeFileSync(
      join(testsDir, "go.plain"),
      ["---", "module: app", "func_id: go", "---", "***conformance tests***", "# check", `{% include 'line.txt', word: "hello", city: "Oslo" %}`].join("\n"),
    );

    const [, tree] = plainFileParser(appPath, [dir], { testDir: join(dir, "tests") });
    const spec = getFunctionalSpecs(tree)[0]!;
    const scenario = spec[CONFORMANCE_TESTS][0]!;
    expect(scenario.text).toBe("Expect {{ word }}");
    expect(scenario.code_variables).toEqual([{ name: "word", value: "Oslo" }]);
  });

  it("uses innermost include scope for nested includes and fails on empty include scope", () => {
    const dir = makeTempDir("plain-liquid-nested-scope-");
    writeFileSync(join(dir, "outer.txt"), `{% include 'inner.txt', innerArg: "a", city: "Oslo" %}`);
    writeFileSync(join(dir, "inner.txt"), `{{ city | code_variable: "ignored" }}`);
    const appPath = join(dir, "app.plain");
    writeFileSync(
      appPath,
      ["***implementation reqs***", "- Use Node.", "", "***functional specs***", "# go", `{% include 'outer.txt', outerArg: "z" %}`].join("\n"),
    );

    const [, tree] = plainFileParser(appPath, [dir]);
    const spec = getFunctionalSpecs(tree)[0]!;
    expect(spec.markdown).toBe("{{ innerArg }}");
    expect(spec.code_variables).toEqual([{ name: "innerArg", value: "Oslo" }]);

    // Inner include with no named arguments must fail even when outer include has named arguments
    writeFileSync(join(dir, "outer.txt"), `{% include 'noargs.txt' %}`);
    writeFileSync(join(dir, "noargs.txt"), `{{ "Oslo" | code_variable }}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);

    writeFileSync(join(dir, "noargs.txt"), `{{ "Oslo" | prohibited_chars: "x" }}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);
  });

  it("does not load templates on commented lines", () => {
    const dir = makeTempDir("plain-liquid-comment-");
    const [expanded, loaded] = getLoadedTemplates([dir], "> {% include 'does-not-exist.txt' %}");
    expect(expanded).toBe("> {% include 'does-not-exist.txt' %}");
    expect(loaded).toEqual({});
  });

  it("validates prohibited_chars, filter scope, undefined variables, and missing templates", () => {
    const templates: Record<string, string> = { "bad.txt": "{{ x | prohibited_chars: '!' }}" };
    const env = createEnvironment({ loadTemplateSource: (name) => templates[name] ?? "" });
    expect(env.parseAndRenderSync("{% include 'bad.txt', x: 'ok' %}")).toBe("ok");
    expect(() => renderPlainSource("{% include 'bad.txt', x: 'hi!' %}", templates, {})).toThrow(InvalidLiquidVariableName);
    expect(() => renderPlainSource("{{ 'x' | code_variable }}", {}, {})).toThrow(PlainSyntaxError);
    expect(() => renderPlainSource("{{ 'x' | prohibited_chars: 'y' }}", {}, {})).toThrow(PlainSyntaxError);
    expect(() => getLoadedTemplates([], "{{ missing_var }}")).toThrow(PlainSyntaxError);
    expect(() => getLoadedTemplates([], "{% include 'missing.txt' %}")).toThrow(PlainSyntaxError);

    const dir = makeTempDir("plain-liquid-errors-");
    const appPath = join(dir, "app.plain");

    writeFileSync(appPath, `***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\n{{ "Oslo" | code_variable }}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);

    writeFileSync(appPath, `***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\n{{ "Oslo" | prohibited_chars: "x" }}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);

    writeFileSync(join(dir, "line.txt"), `{{ city | prohibited_chars: "s" }}`);
    writeFileSync(appPath, `***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\n{% include 'line.txt', city: "Oslo" %}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(InvalidLiquidVariableName);

    writeFileSync(join(dir, "line.txt"), `{{ city | code_variable }}`);
    writeFileSync(appPath, `***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\n{% include 'line.txt', word: "hello" %}`);
    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);
  });

  it("formats Liquid syntax errors with template name and position", () => {
    const msg = liquidErrorMessage(Object.assign(new Error("tag not closed"), { token: { begin: 5, input: "line1\n{% if" } }), "demo.plain");
    expect(msg).toContain("Invalid Liquid");
    expect(msg).toContain("demo.plain");
  });

  it("writes nothing to stdout or stderr while parsing", () => {
    const dir = makeTempDir("plain-quiet-");
    const appPath = join(dir, "app.plain");
    writeFileSync(appPath, "***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\nHello");
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { plainFileParser } from "./src/plain/index.ts";
         plainFileParser(${JSON.stringify(appPath)}, [${JSON.stringify(dir)}]);
         plainFileParser(${JSON.stringify(appPath)}, [${JSON.stringify(dir)}]);
         process.stdout.write(JSON.stringify("done"));`,
      ],
      { encoding: "utf8" },
    );
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('"done"');
    expect(run.stderr).toBe("");
  });
});
