import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { promptLibrary, promptPartials, promptValues, PROMPTS_DIR } from "../../src/prompts/prompts.ts";

describe("a prompt template", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function library(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "turri-prompts-"));
    dirs.push(dir);
    for (const [name, text] of Object.entries(files)) {
      const file = `${join(dir, ...name.split("/"))}.md`;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return promptLibrary(dir);
  }

  it("puts each value in as it is, and leaves out the file's last newline", () => {
    const prompts = library({ "area/task": "Build <{{module}}> & test it.\n" });
    expect(prompts.render("area/task", { module: "a<b>" })).toBe("Build <a<b>> & test it.");
  });

  it("keeps only its last newline out, so a prompt can end with a blank line", () => {
    const prompts = library({ task: "one\n\n" });
    expect(prompts.render("task")).toBe("one\n");
  });

  it("keeps or leaves out a passage by a flag, a block tag alone on its line taking the line with it", () => {
    const prompts = library({ task: "first\n{{#if more}}\nsecond\n{{else}}\nnone\n{{/if}}\nlast\n" });
    expect(prompts.render("task", { more: true })).toBe("first\nsecond\nlast");
    expect(prompts.render("task", { more: false })).toBe("first\nnone\nlast");
  });

  it("keeps a passage inside a line as it is around the tags", () => {
    const prompts = library({ task: "run {{#if one}}one test{{else}}the suite{{/if}} now\n" });
    expect(prompts.render("task", { one: true })).toBe("run one test now");
    expect(prompts.render("task", { one: false })).toBe("run the suite now");
  });

  it("drops a passage at the end of the file with its line", () => {
    const prompts = library({ task: "a\n{{#if b}}\nb\n{{/if}}\n" });
    expect(prompts.render("task", { b: true })).toBe("a\nb");
    expect(prompts.render("task", { b: false })).toBe("a");
  });

  it("nests passages", () => {
    const prompts = library({ task: "{{#if a}}\nA\n{{#if b}}\nB\n{{/if}}\n{{/if}}\nend\n" });
    expect(prompts.render("task", { a: true, b: true })).toBe("A\nB\nend");
    expect(prompts.render("task", { a: true, b: false })).toBe("A\nend");
    expect(prompts.render("task", { a: false, b: true })).toBe("end");
  });

  it("includes another prompt in place, with the same values, and needs its values too", () => {
    const prompts = library({ "shared/rules": "- never {{what}}\n", task: "Rules:\n{{> shared/rules}}\nDone.\n" });
    expect(prompts.render("task", { what: "skip" })).toBe("Rules:\n- never skip\nDone.");
    expect([...prompts.values("task")]).toEqual([["what", "text"]]);
    expect(prompts.partials("task")).toEqual(["shared/rules"]);
  });

  it("keeps the failure prompt and its partials from startup even before their first use", () => {
    const name = "regenerate/test-scripts-failure";
    const prompts = library({
      [name]: "Exit {{staticChecksFailed}}: {{> regenerate/findings}}",
      "regenerate/findings": "{{output}}",
    });
    const dir = dirs.at(-1)!;
    // A checkout changes during a pulse. The already loaded caller still supplies the original arguments.
    writeFileSync(join(dir, "regenerate", "test-scripts-failure.md"), "Exit 80: {{output}}");
    rmSync(join(dir, "regenerate", "findings.md"));
    const values = { staticChecksFailed: "80", output: "complexity exceeded" };
    expect(prompts.render(name, values)).toBe("Exit 80: complexity exceeded");
    expect(() => promptLibrary(dir).render(name, values)).toThrow(/given staticChecksFailed, which it does not use/);
  });

  it("stands a partial alone on its line for the line: indented as its tag, and gone when it renders nothing", () => {
    const prompts = library({ list: "{{#if any}}\n- one\n- two\n{{/if}}\n", task: "Items:\n  {{> list}}\nEnd.\n" });
    expect(prompts.render("task", { any: true })).toBe("Items:\n  - one\n  - two\nEnd.");
    expect(prompts.render("task", { any: false })).toBe("Items:\nEnd.");
  });

  it("shows no agent a note, and a note alone on its line takes the line", () => {
    const prompts = library({ task: "{{!-- Who reads this: {{the coder}}. --}}\nWork.{{!-- inline --}}\n" });
    expect(prompts.render("task")).toBe("Work.");
  });

  it("writes two braces escaped with a backslash as they are", () => {
    const prompts = library({ task: "A template reads \\{{ variable_name }}.\n" });
    expect(prompts.render("task")).toBe("A template reads {{ variable_name }}.");
  });

  it("reads a file with Windows line endings as one with Unix ones", () => {
    const prompts = library({ task: "one\r\n{{#if two}}\r\ntwo\r\n{{/if}}\r\n" });
    expect(prompts.render("task", { two: true })).toBe("one\ntwo");
  });

  it("refuses a value it needs and is not given, one of the wrong kind, and one it does not use", () => {
    const prompts = library({ task: "{{name}}{{#if flag}}!{{/if}}\n" });
    expect(() => prompts.render("task", { flag: true })).toThrow(/no value for \{\{name\}\}/);
    expect(() => prompts.render("task", { name: "x" })).toThrow(/no value for \{\{#if flag\}\}/);
    expect(() => prompts.render("task", { name: true, flag: true })).toThrow(/name is a text/);
    expect(() => prompts.render("task", { name: "x", flag: "yes" })).toThrow(/flag is a flag/);
    expect(() => prompts.render("task", { name: "x", flag: true, other: "y" })).toThrow(/given other, which it does not use/);
  });

  it("refuses what is not its syntax", () => {
    expect(() => library({ task: "{{#each items}}x{{/each}}\n" }).render("task")).toThrow(/the only block is/);
    expect(() => library({ task: "{{#if a}}x\n" }).render("task", { a: true })).toThrow(/never closed/);
    expect(() => library({ task: "x{{/if}}\n" }).render("task")).toThrow(/closes no/);
    expect(() => library({ task: "{{{raw}}}\n" }).render("task")).toThrow(/three braces/);
    expect(() => library({ task: "a {{ b\n" }).render("task")).toThrow(/two braces that open no tag/);
    expect(() => library({ task: "{{a}} and {{#if a}}x{{/if}}\n" }).render("task")).toThrow(/both as a text and as a flag/);
    expect(() => library({ task: "{{> task}}\n" }).render("task")).toThrow(/includes itself/);
    expect(() => library({ Task: "x\n" }).render("Task")).toThrow(/lowercase/);
  });
});

/** Every prompt in genome/prompts, by name. */
function promptNames(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      return statSync(path).isDirectory() ? walk(path) : entry.endsWith(".md") ? [relative(PROMPTS_DIR, path).slice(0, -3).split(sep).join("/")] : [];
    });
  return walk(PROMPTS_DIR).sort();
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : entry.endsWith(".ts") ? [path] : [];
  });
}

interface PromptCall {
  where: string;
  /** The name, or what a name made as the code runs starts with. */
  name: string;
  dynamic: boolean;
  /** The values it gives, or null when they are not written as an object of their own. */
  values: string[] | null;
}

/** Every call to formatPrompt in src/, and every string in src/ that names a prompt. */
function promptUses(): { calls: PromptCall[]; strings: Set<string> } {
  const calls: PromptCall[] = [];
  const strings = new Set<string>();
  for (const file of sourceFiles("src")) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) strings.add(node.text);
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "formatPrompt") {
        const [nameArg, valuesArg] = node.arguments;
        const where = `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
        const dynamic = nameArg === undefined || !(ts.isStringLiteral(nameArg) || ts.isNoSubstitutionTemplateLiteral(nameArg));
        const name =
          nameArg === undefined
            ? ""
            : ts.isStringLiteral(nameArg) || ts.isNoSubstitutionTemplateLiteral(nameArg)
              ? nameArg.text
              : ts.isTemplateExpression(nameArg)
                ? nameArg.head.text
                : "";
        let values: string[] | null = [];
        if (valuesArg !== undefined) {
          values =
            ts.isObjectLiteralExpression(valuesArg) &&
            valuesArg.properties.every((p) => (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) || ts.isShorthandPropertyAssignment(p))
              ? valuesArg.properties.map((p) => (p.name as ts.Identifier | ts.StringLiteral).text)
              : null;
        }
        calls.push({ where, name, dynamic, values });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { calls, strings };
}

describe("the prompts in genome/prompts", () => {
  const names = promptNames();
  const { calls, strings } = promptUses();

  it("all parse", () => {
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(() => promptValues(name), name).not.toThrow();
  });

  it("are each called with exactly the values they use", () => {
    const wrong: string[] = [];
    for (const call of calls) {
      if (call.values === null) {
        wrong.push(`${call.where}: give formatPrompt its values as an object written out, so they can be checked against ${call.name}`);
        continue;
      }
      // A name made as the code runs - `capture/${name}` - can be any prompt of its folder whose name in it the code
      // has as a string: each is held to the values given.
      const named = call.dynamic ? names.filter((name) => name.startsWith(call.name) && strings.has(name.slice(call.name.length))) : [call.name];
      if (call.dynamic && (!call.name.endsWith("/") || named.length === 0))
        wrong.push(`${call.where}: a name made as the code runs is \`<folder>/\${...}\`, its folder holding prompts`);
      for (const name of named) {
        if (!names.includes(name)) {
          wrong.push(`${call.where}: no prompt ${name} in genome/prompts`);
          continue;
        }
        const needed = [...promptValues(name).keys()].sort();
        const given = [...call.values].sort();
        if (needed.join(",") !== given.join(",")) wrong.push(`${call.where}: ${name} uses {${needed.join(", ")}}, given {${given.join(", ")}}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("are each used: rendered, included by another, or named in the code", () => {
    const included = new Set(names.flatMap((name) => promptPartials(name)));
    const rendered = new Set(calls.filter((call) => !call.dynamic).map((call) => call.name));
    // A prompt of a folder whose prompts are named as the code runs is used where the code names it after its folder.
    const dynamic = calls.filter((call) => call.dynamic).map((call) => call.name);
    const unused = names.filter((name) => {
      if (rendered.has(name) || included.has(name) || strings.has(name)) return false;
      const folder = dynamic.find((prefix) => name.startsWith(prefix));
      return folder === undefined || !strings.has(name.slice(folder.length));
    });
    expect(unused).toEqual([]);
  });
});
