import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { LIBRARY_ORDER } from "./libraries.ts";
import { namedReExport, typescriptFiles, visitImports } from "./source.ts";

const LIBRARY_RANK: Record<string, number> = Object.fromEntries(LIBRARY_ORDER.map((lib, index) => [lib, index]));

function wildcardExportsIn(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const violations: string[] = [];
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node) && (node.exportClause === undefined || ts.isNamespaceExport(node.exportClause))) {
      violations.push(`${at(node)} uses wildcard export * instead of an explicit named contract`);
    }
  }
  return violations;
}

function apiManifestViolations(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const violations: string[] = [];
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
  for (const node of source.statements) {
    if (namedReExport(node)) continue;
    violations.push(`${at(node)} defines inline code or non-named re-export in public API manifest`);
  }
  return violations;
}

function libraryCrossings(file: string, text: string): string[] {
  const parts = file.split("/");
  const fromLib = parts[1];
  if (parts.length < 3 || fromLib === undefined || !(fromLib in LIBRARY_RANK)) {
    return [`${file}:1 sits outside the core's declared libraries (${LIBRARY_ORDER.join(", ")})`];
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const violations: string[] = [];
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
  // A library's consumers import a name from its owner. Only public entry points assemble names from other libraries.
  const imported = new Set<string>();
  const check = (node: ts.Node, importPath: string | undefined) => {
    if (importPath === undefined || !importPath.startsWith(".")) return;
    const target = posix.normalize(posix.join(posix.dirname(file), importPath));
    const targetParts = target.split("/");
    if (targetParts[0] === "tests") violations.push(`${at(node)} imports test code ${importPath}`);
    if (targetParts[0] !== "src") return;
    const toLib = targetParts[1];
    if (toLib === undefined || !(toLib in LIBRARY_RANK)) {
      violations.push(`${at(node)} imports ${importPath} (${target}) outside declared libraries`);
      return;
    }
    if (toLib === fromLib) return;
    if (fromLib !== "api") {
      if (ts.isExportDeclaration(node)) violations.push(`${at(node)} re-exports ${importPath} outside the public API`);
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        if (clause?.name) imported.add(clause.name.text);
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) imported.add(bindings.name.text);
        else if (bindings) for (const element of bindings.elements) imported.add(element.name.text);
      }
    }
    if (target !== `src/${toLib}/index.ts`) {
      violations.push(`${at(node)} imports ${importPath} directly instead of src/${toLib}/index.ts`);
    }
    if (LIBRARY_RANK[toLib]! > LIBRARY_RANK[fromLib]!) {
      violations.push(`${at(node)} imports upward from ${fromLib} (layer ${LIBRARY_RANK[fromLib]}) into ${toLib} (layer ${LIBRARY_RANK[toLib]})`);
    }
  };
  visitImports(source, check);
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) {
      const name = (element.propertyName ?? element.name).text;
      if (imported.has(name)) violations.push(`${at(element)} passes on ${name} from another library`);
    }
  }
  return violations;
}

describe("the core's layered library boundaries", () => {
  const files = typescriptFiles("src");

  it("keeps every source file inside a declared library with zero loose .ts files at src/ root", () => {
    const loose = files
      .map(({ file }) => file)
      .filter((file) => {
        const parts = file.split("/");
        return parts.length < 3 || parts[1] === undefined || !(parts[1] in LIBRARY_RANK);
      });
    expect(loose, loose.join("\n")).toEqual([]);
  });

  it("exposes an explicit named index.ts interface on every internal library with zero export * barrels", () => {
    const missing = LIBRARY_ORDER.filter((lib) => lib !== "api" && !existsSync(join("src", lib, "index.ts")));
    expect(missing).toEqual([]);
    const wildcards = files.filter(({ file }) => /^src\/[^/]+\/index\.ts$/.test(file)).flatMap(({ file, text }) => wildcardExportsIn(file, text));
    expect(wildcards, wildcards.join("\n")).toEqual([]);
  });

  it("keeps every src/api/*.ts file as a pure named-export manifest with zero inline implementation", () => {
    const violations = files.filter(({ file }) => file.startsWith("src/api/")).flatMap(({ file, text }) => apiManifestViolations(file, text));
    expect(violations, violations.join("\n")).toEqual([]);
  });

  it("imports across libraries strictly downward and only through each library's index.ts", () => {
    const found = files.flatMap(({ file, text }) => libraryCrossings(file, text));
    expect(found, found.join("\n")).toEqual([]);
  });

  it("reserves cross-library re-exports for the public entries, including renamed imports and types", () => {
    const direct = 'export { coreVersion } from "../system/index.ts";';
    expect(libraryCrossings("src/api/system.ts", direct)).toEqual([]);
    expect(libraryCrossings("src/project/index.ts", direct)).toEqual(["src/project/index.ts:1 re-exports ../system/index.ts outside the public API"]);
    const indirect = 'export type { Pair as Models };\nimport type { ModelPair as Pair } from "../project/index.ts";';
    expect(libraryCrossings("src/models/init-config.ts", indirect)).toEqual(["src/models/init-config.ts:1 passes on Pair from another library"]);
  });

  it("catches loose files, internal file bypasses, upward layer imports, export * barrels, and inline api code", () => {
    expect(libraryCrossings("src/loose.ts", "export const x = 1;\n")).toEqual([
      `src/loose.ts:1 sits outside the core's declared libraries (${LIBRARY_ORDER.join(", ")})`,
    ]);
    expect(libraryCrossings("src/regenerate/regenerate.ts", 'import { createExecutor } from "../agent/pi.ts";\n')).toEqual([
      "src/regenerate/regenerate.ts:1 imports ../agent/pi.ts directly instead of src/agent/index.ts",
    ]);
    expect(libraryCrossings("src/project/config.ts", 'import { createTurri } from "../session/index.ts";\n')).toEqual([
      `src/project/config.ts:1 imports upward from project (layer ${LIBRARY_RANK.project}) into session (layer ${LIBRARY_RANK.session})`,
    ]);
    expect(wildcardExportsIn("src/project/index.ts", 'export * from "./config.ts";\n')).toEqual([
      "src/project/index.ts:1 uses wildcard export * instead of an explicit named contract",
    ]);
    expect(apiManifestViolations("src/api/project.ts", "export function helper() { return 1; }\n")).toEqual([
      "src/api/project.ts:1 defines inline code or non-named re-export in public API manifest",
    ]);
  });
});
