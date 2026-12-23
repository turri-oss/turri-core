/**
 * Unit tests for Liquid template expansion and custom filters (`plain:expand-source`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { getLoadedTemplates } from "../../src/plain/files.ts";
import { renderPlainSource } from "../../src/plain/liquid.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:expand-source", () => {
  it("expands includes with indentation, code_variable, and comment preservation", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-liquid-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, "greet.txt"), 'Hello {{ name | code_variable: "USER" }}\nLine 2   \n');

    const src = '  {% include "greet.txt", name: "Alice" %}\n> {% include "missing.txt" %}';
    const [expanded, loaded] = getLoadedTemplates([dir], src, "app.plain");
    expect(Object.keys(loaded)).toEqual(["greet.txt"]);
    expect(expanded).toContain("Line 2");

    const codeVars: Record<string, Record<string, string>> = {};
    const rendered = renderPlainSource(src, loaded, codeVars);
    expect(rendered).toBe('  Hello {{ USER }}\n  Line 2\n> {% include "missing.txt" %}');
    expect(codeVars["__all__"]).toEqual({ USER: "Alice" });
  });

  it("rejects prohibited_chars and missing templates", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-liquid-err-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, "bad.txt"), '{{ val | prohibited_chars: "<>" }}');

    expect(() => getLoadedTemplates([dir], '{% include "bad.txt", val: "a<b>" %}', "app.plain")).toThrow(PlainSyntaxError);
    expect(() => getLoadedTemplates([dir], '{% include "none.txt" %}', "app.plain")).toThrow(PlainSyntaxError);
  });

  it("rejects invalid filter scope, undefined variables, invalid code_variable names, and Liquid syntax errors", () => {
    expect(() => renderPlainSource('{{ "x" | prohibited_chars: "a" }}', {}, {})).toThrow(/prohibited_chars/);
    expect(() => renderPlainSource("{{ missing_var }}", {}, {})).toThrow(/undefined variable: missing_var/);
    expect(() => renderPlainSource('{% include "badvar.txt" %}', { "badvar.txt": '{{ "v" | code_variable: "123bad" }}' }, {})).toThrow(
      /Invalid Liquid variable name/,
    );
    expect(() => getLoadedTemplates([], "{% if %}", "app.plain")).toThrow(/app\.plain/);
  });

  it("uses innermost include first named argument for code_variable without name and returns filtered value in discovery", () => {
    const vars: Record<string, Record<string, string>> = {};
    const templates = {
      "outer.txt": "A {{ 'other' | code_variable }} {% include 'inner.txt', inner_var: 'Val2' %}",
      "inner.txt": "B {{ inner_var | code_variable }}",
    };
    const rendered = renderPlainSource("{% include 'outer.txt', outer_var: 'Val1' %}", templates, vars);
    expect(rendered).toBe("A {{ outer_var }} B {{ inner_var }}");
    expect(vars["__all__"]).toEqual({ outer_var: "other", inner_var: "Val2" });

    // Discovery returns filtered value unchanged without placeholder markers
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-liquid-disc-"));
    try {
      fs.writeFileSync(path.join(dir, "line.txt"), "Visit {{ city | code_variable }}");
      const [discovered] = getLoadedTemplates([dir], "{% include 'line.txt', city: 'Oslo' %}");
      expect(discovered).toBe("Visit Oslo");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
