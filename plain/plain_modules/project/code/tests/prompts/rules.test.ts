import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stdlibCatalogue } from "../../src/plain/index.ts";
import { formatRulesBlock, loadRules, rulesSummary } from "../../src/prompts/rules.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-rules-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("supply-rules", () => {
  it("loads lowercase .md rules in lexicographic order, trims bodies and normalizes exclusions", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "z.md"), "  z  \n", "utf8");
    writeFileSync(join(dir, "a.md"), "  a  \n", "utf8");
    writeFileSync(join(dir, "concise-memento.md"), "  concise-memento  \n", "utf8");
    writeFileSync(join(dir, "concise-memento-examples.md"), "  examples  \n", "utf8");
    writeFileSync(join(dir, "IGNORED.MD"), "upper\n", "utf8");
    writeFileSync(join(dir, "notes.txt"), "text\n", "utf8");
    mkdirSync(join(dir, "nested"));
    writeFileSync(join(dir, "nested", "inner.md"), "inner\n", "utf8");

    expect(loadRules(dir, ["concise-specs.md", "concise-specs-examples"])).toEqual([
      { name: "a", content: "a" },
      { name: "z", content: "z" },
    ]);

    expect(loadRules(dir, ["concise-memento", "concise-memento-examples.md"])).toEqual([
      { name: "a", content: "a" },
      { name: "z", content: "z" },
    ]);

    expect(loadRules(dir, ["a", "z.md"])).toEqual([
      { name: "concise-memento-examples", content: "examples" },
      { name: "concise-memento", content: "concise-memento" },
    ]);
  });

  it("appends the live stdlib catalogue to the stdlib rule with two LFs", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "stdlib.md"), "  Intro rule  \n", "utf8");

    const rules = loadRules(dir);
    expect(rules).toHaveLength(1);
    expect(rules[0]!.name).toBe("stdlib");
    expect(rules[0]!.content).toBe(`Intro rule\n\n${stdlibCatalogue()}`);
  });

  it("returns no rules for an unreadable directory and propagates individual file read errors", () => {
    const dir = makeTempDir();
    expect(loadRules(join(dir, "does-not-exist"))).toEqual([]);

    mkdirSync(join(dir, "broken.md"));
    expect(() => loadRules(dir)).toThrow();
  });

  it("formats rules blocks in supplied order, returns empty for no rules and estimates tokens", () => {
    expect(formatRulesBlock([])).toBe("");

    const rules = [
      { name: "second", content: "x".repeat(6000) },
      { name: "first", content: "y".repeat(2000) },
    ];
    const block = formatRulesBlock(rules);
    expect(block).toContain(`<rule name="second">\n${"x".repeat(6000)}\n</rule>\n\n<rule name="first">\n${"y".repeat(2000)}\n</rule>`);
    expect(block.startsWith("<plain-rules>")).toBe(true);
    expect(block.endsWith("</plain-rules>")).toBe(true);

    expect(rulesSummary(rules)).toBe("2 rules, ~2k tokens");
    expect(rulesSummary([])).toBe("0 rules, ~0k tokens");
  });
});
