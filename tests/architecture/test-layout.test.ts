import { posix } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { LIBRARY_ORDER } from "./libraries.ts";
import { namedReExport, typescriptFiles, visitImports } from "./source.ts";

const domains = new Set<string>([...LIBRARY_ORDER, "architecture"]);

/** Suites may reach the source they exercise or mock directly. Only support is shared between test domains. */
function testCrossings(file: string, text: string): string[] {
  const parts = file.split("/");
  const domain = parts[1];
  if (parts.length < 3 || !domain || (!domains.has(domain) && domain !== "support")) return [`${file}: outside a test domain`];
  if (domain === "support" && file.endsWith(".test.ts")) return [`${file}: move this suite to its domain`];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const check = (node: ts.Node, importPath: string | undefined) => {
    if (!importPath?.startsWith(".")) return;
    const target = posix.join(posix.dirname(file), importPath);
    if (!target.startsWith("tests/")) return;
    if (!target.endsWith(".test.ts") && (target.split("/")[1] === domain || target === "tests/support/index.ts")) return;
    violations.push(
      `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} imports ${importPath} - share helpers through tests/support/index.ts`,
    );
  };
  visitImports(source, check);
  if (file === "tests/support/index.ts" && !source.statements.every(namedReExport)) {
    violations.push(`${file}: expose only named helper exports`);
  }
  return violations;
}

describe("test ownership", () => {
  it("keeps suites independent and gives each source library a test domain", () => {
    const files = typescriptFiles("tests");
    const covered = new Set(files.filter(({ file }) => file.endsWith(".test.ts")).map(({ file }) => file.split("/")[1]));
    expect(LIBRARY_ORDER.filter((lib) => !covered.has(lib))).toEqual([]);
    expect(files.flatMap(({ file, text }) => testCrossings(file, text))).toEqual([]);
  });

  it("rejects loose tests, imports of suites and shortcuts into shared or neighbouring helpers", () => {
    expect(testCrossings("tests/example.test.ts", "")).toHaveLength(1);
    const file = "tests/chat/example.test.ts";
    expect(testCrossings(file, 'import "./chats.test.ts";')).toHaveLength(1);
    expect(testCrossings(file, 'await import("../support/test-scripts.ts");')).toHaveLength(1);
    expect(testCrossings(file, 'export { helper } from "../session/helper.ts";')).toHaveLength(1);
    expect(testCrossings(file, 'import { writePlain } from "../support/index.ts";')).toEqual([]);
  });
});
