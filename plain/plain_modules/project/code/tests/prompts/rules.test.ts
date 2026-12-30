import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stdlibCatalogue } from "../../src/plain/index.ts";
import { formatRulesBlock, loadRules, ruleFiles, rulesSummary } from "../../src/prompts/rules.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-rules-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("supply-rules", () => {
  it("lists and loads lowercase .md files in UTF-16 order with legacy concise-specs exclusions", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "z.md"), "  z  \n", "utf8");
    writeFileSync(join(dir, "a.md"), "  a  \n", "utf8");
    writeFileSync(join(dir, "B.md"), "  B  \n", "utf8");
    writeFileSync(join(dir, "concise-memento.md"), "  cm  \n", "utf8");
    writeFileSync(join(dir, "concise-memento-examples.md"), "  cme  \n", "utf8");
    writeFileSync(join(dir, "skip.md"), "  skip  \n", "utf8");
    writeFileSync(join(dir, "ignore.MD"), "upper", "utf8");
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "sub", "nested.md"), "nested", "utf8");

    const offLegacy = ["concise-specs.md", "concise-specs-examples", "skip.md"];
    const offCurrent = ["concise-memento", "concise-memento-examples.md", "skip"];

    expect(ruleFiles(dir, offLegacy)).toEqual(["B.md", "a.md", "z.md"]);
    expect(ruleFiles(dir, offCurrent)).toEqual(["B.md", "a.md", "z.md"]);

    const expectedLoaded = [
      { name: "B", content: "B" },
      { name: "a", content: "a" },
      { name: "z", content: "z" },
    ];
    expect(loadRules(dir, offLegacy)).toEqual(expectedLoaded);
    expect(loadRules(dir, offCurrent)).toEqual(expectedLoaded);
  });

  it("lists entries without reading bodies and propagates individual read errors when loading", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "stdlib.md"), "Stdlib intro.\n", "utf8");
    mkdirSync(join(dir, "notes.md"));

    expect(ruleFiles(dir)).toEqual(["notes.md", "stdlib.md"]);
    expect(() => loadRules(dir)).toThrow();
  });

  it("appends the live stdlib catalogue to the stdlib rule", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "stdlib.md"), "  Use stdlib.  \n", "utf8");

    const rules = loadRules(dir);
    expect(rules).toHaveLength(1);
    expect(rules[0]!.name).toBe("stdlib");
    expect(rules[0]!.content).toBe(`Use stdlib.\n\n${stdlibCatalogue()}`);
  });

  it("returns empty lists for missing folders", () => {
    const missing = join(makeTempDir(), "absent");
    expect(ruleFiles(missing)).toEqual([]);
    expect(loadRules(missing)).toEqual([]);
  });

  it("formats rules blocks and estimates token counts", () => {
    expect(formatRulesBlock([])).toBe("");
    expect(rulesSummary([])).toBe("0 rules, ~0k tokens");

    const rules = [
      { name: "first", content: "a".repeat(2000) },
      { name: "second", content: "b".repeat(4000) },
    ];
    expect(rulesSummary(rules)).toBe("2 rules, ~2k tokens");

    const block = formatRulesBlock(rules);
    expect(block).toContain(`<rule name="first">\n${"a".repeat(2000)}\n</rule>\n\n<rule name="second">\n${"b".repeat(4000)}\n</rule>`);
    expect(block.endsWith("</plain-rules>")).toBe(true);
  });
});
