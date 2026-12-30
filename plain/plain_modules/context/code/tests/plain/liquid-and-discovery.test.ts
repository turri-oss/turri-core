import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidLiquidVariableName, PlainSyntaxError } from "../../src/plain/errors.ts";
import { getLoadedTemplates } from "../../src/plain/files.ts";
import { renderPlainSource } from "../../src/plain/liquid.ts";
import { getFunctionalSpecs } from "../../src/plain/memento.ts";
import { plainFileParser } from "../../src/plain/parser.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-liquid-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("expand-source", () => {
  it("exercises getLoadedTemplates and renderPlainSource directly for nested includes and prohibited_chars", () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "bad.txt"), "{{ x | prohibited_chars: '!' }}");
    writeFileSync(join(dir, "outer.txt"), "{% include 'bad.txt', x: 'ok' %}");
    writeFileSync(join(dir, "empty.txt"), "{{ 'ok' | prohibited_chars: '!' }}");
    writeFileSync(join(dir, "empty_cv.txt"), "{{ 'ok' | code_variable }}");

    // Permitted value renders unchanged in both discovery and direct rendering
    const [okDiscovered, loaded] = getLoadedTemplates([dir], "{% include 'bad.txt', x: 'ok' %}");
    expect(okDiscovered).toBe("ok");
    expect(loaded).toEqual({ "bad.txt": "{{ x | prohibited_chars: '!' }}" });
    expect(renderPlainSource("{% include 'bad.txt', x: 'ok' %}", loaded, {})).toBe("ok");

    // Nested discovery returns both loaded template texts
    const [, nestedLoaded] = getLoadedTemplates([dir], "{% include 'outer.txt', val: 'ok' %}");
    expect(nestedLoaded).toEqual({
      "outer.txt": "{% include 'bad.txt', x: 'ok' %}",
      "bad.txt": "{{ x | prohibited_chars: '!' }}",
    });

    // Prohibited character throws actual InvalidLiquidVariableName at all boundaries
    const expectedCharMsg = "'!' is not a valid character for variable 'x' (value: 'hi!').";
    for (const run of [
      () => getLoadedTemplates([dir], "{% include 'bad.txt', x: 'hi!' %}"),
      () => renderPlainSource("{% include 'bad.txt', x: 'hi!' %}", loaded, {}),
    ]) {
      let caught: unknown;
      try {
        run();
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(InvalidLiquidVariableName);
      expect((caught as Error).name).toBe("InvalidLiquidVariableName");
      expect((caught as Error).message).toBe(expectedCharMsg);
    }

    // Nested include with prohibited character
    writeFileSync(join(dir, "wrap.txt"), "{% include 'bad.txt', x: 'hi!' %}");
    let nestedErr: unknown;
    try {
      getLoadedTemplates([dir], "{% include 'wrap.txt', outer: 'a' %}");
    } catch (e) {
      nestedErr = e;
    }
    expect(nestedErr).toBeInstanceOf(InvalidLiquidVariableName);
    expect((nestedErr as Error).message).toBe(expectedCharMsg);

    // Bad filter scope, missing template, invalid arguments at both boundaries
    for (const [src, msg] of [
      ["{{ 'ok' | code_variable }}", "Invalid use of code_variable filter!"],
      ["{{ 'ok' | prohibited_chars: '!' }}", "Invalid use of prohibited_chars filter!"],
      ["{% include 'empty.txt' %}", "Invalid use of prohibited_chars filter!"],
      ["{% include 'empty_cv.txt' %}", "Invalid use of code_variable filter!"],
      ["{% include 'absent.txt' %}", "Template not found: absent.txt"],
      ["{% include 'bad.txt', x: 12 %}", "Invalid include tag arguments: 'bad.txt', x: 12"],
    ] as const) {
      let dErr: unknown;
      try {
        getLoadedTemplates([dir], src);
      } catch (e) {
        dErr = e;
      }
      expect(dErr).toBeInstanceOf(PlainSyntaxError);
      expect((dErr as Error).message).toBe(msg);

      let rErr: unknown;
      try {
        renderPlainSource(
          src,
          { "bad.txt": "{{ x | prohibited_chars: '!' }}", "empty.txt": "{{ 'ok' | prohibited_chars: '!' }}", "empty_cv.txt": "{{ 'ok' | code_variable }}" },
          {},
        );
      } catch (e) {
        rErr = e;
      }
      expect(rErr).toBeInstanceOf(PlainSyntaxError);
      expect((rErr as Error).message).toBe(msg);
    }

    // Undefined variable at discovery throws PlainSyntaxError
    let undefErr: unknown;
    try {
      getLoadedTemplates([dir], "{{ missing_var }}");
    } catch (e) {
      undefErr = e;
    }
    expect(undefErr).toBeInstanceOf(PlainSyntaxError);
    expect((undefErr as Error).message).toMatch(/^Undefined liquid variable:.*missing_var/);
  });

  it("handles code_variable with first named arg, ignored alias/invalid name, nested includes and full module parse errors", () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "inner.txt"), "{{ city | code_variable: '123bad' }}");
    writeFileSync(join(dir, "outer.txt"), "{% include 'inner.txt', word: 'hello', city: 'Oslo' %} in {{ country | code_variable }}");
    writeFileSync(
      join(dir, "app.plain"),
      ["***implementation reqs***", "- Use Node.", "", "***functional specs***", "# go", "{% include 'outer.txt', country: 'Norway' %}"].join("\n"),
    );

    const [, tree] = plainFileParser(join(dir, "app.plain"), [dir]);
    const spec = getFunctionalSpecs(tree)[0]!;
    expect(spec.markdown).toBe("{{ word }} in {{ country }}");
    expect(spec.code_variables).toEqual([
      { name: "word", value: "Oslo" },
      { name: "country", value: "Norway" },
    ]);

    // Full module parsing preserves InvalidLiquidVariableName class identity
    writeFileSync(join(dir, "bad.txt"), "{{ x | prohibited_chars: '!' }}");
    writeFileSync(join(dir, "fail.plain"), "***implementation reqs***\n- Use Node.\n\n***functional specs***\n# go\n{% include 'bad.txt', x: 'hi!' %}\n");
    let modErr: unknown;
    try {
      plainFileParser(join(dir, "fail.plain"), [dir]);
    } catch (e) {
      modErr = e;
    }
    expect(modErr).toBeInstanceOf(InvalidLiquidVariableName);
    expect((modErr as Error).message).toBe("'!' is not a valid character for variable 'x' (value: 'hi!').");
  });

  it("does not load includes on commented lines and preserves indentation", () => {
    const dir = makeTemp();
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "multi.txt"), "Line 1\nLine 2\n");
    const [out, loaded] = getLoadedTemplates([dir], "> {% include 'nonexistent.txt' %}\n  {% include 'multi.txt' %}");
    expect(out).toBe("> {% include 'nonexistent.txt' %}\n  Line 1\n  Line 2");
    expect(Object.keys(loaded)).toEqual(["multi.txt"]);
  });
});
