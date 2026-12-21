import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import ts from "typescript";

export const stringOf = (node: ts.Node | undefined) => (node !== undefined && ts.isStringLiteralLike(node) ? node.text : undefined);

export function namedReExport(node: ts.Statement): boolean {
  return ts.isExportDeclaration(node) && !!node.moduleSpecifier && !!node.exportClause && ts.isNamedExports(node.exportClause);
}

/** Imports, re-exports and literal dynamic and type imports, for both sides of the test boundary. */
export function visitImports(source: ts.SourceFile, check: (node: ts.Node, importPath: string | undefined) => void): void {
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
      check(node, stringOf(node.moduleSpecifier));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      check(node, stringOf(node.argument.literal));
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      check(node, stringOf(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/** TypeScript files named from the repository's root with `/`. */
export function typescriptFiles(root: "src" | "tests"): Array<{ file: string; text: string }> {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts"))
    .sort()
    .map((path) => ({ file: `${root}/${path.split(sep).join("/")}`, text: readFileSync(join(root, path), "utf8") }));
}
