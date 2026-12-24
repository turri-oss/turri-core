import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { base, project } from "./dependencies.mjs";
import { checkSdkDocs } from "./sdk-documentation.mjs";

// SDK lists describe the published documentation. The parser also has a complete per-file type contract.
export function checkInterfaces(ts, build, targetModule) {
  const errors = [];
  const bundles = new Map();
  for (const entry of readdirSync(join(build, "src"), { withFileTypes: true })) {
    const library = entry.name;
    if (!entry.isDirectory() || !readdirSync(join(build, "src", library)).some((f) => f.endsWith(".ts"))) continue;
    const path = join(project, "resources", "interface", `${library}.d.ts`);
    const required = library === "plain" || library === "system" || library === targetModule;
    const bundle = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (required && !bundle) errors.push(`Interface contract: missing declaration bundle resources/interface/${library}.d.ts`);
    else if (required || /^\/\/ SDK: /m.test(bundle)) bundles.set(library, bundle);
  }
  if (!bundles.size) return errors;
  const config = ts.readConfigFile(join(base, "tsconfig.json"), ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, " "));
  const { fileNames, options } = ts.parseJsonConfigFileContent(config.config, ts.sys, build, {
    noEmit: false,
    declaration: true,
    emitDeclarationOnly: true,
    rewriteRelativeImportExtensions: true,
  });
  const program = ts.createProgram(fileNames, options);
  for (const [library, bundle] of bundles) checkSdkDocs(ts, program, build, library, bundle, errors);
  if (bundles.has("plain")) errors.push(...compareBundle(ts, program, build, bundles.get("plain")));
  return errors;
}

// Both directions, plus exact type equality: ordinary assignability misses extra optional fields and `any`.
const prelude = [
  "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? [A, B] extends [B, A] ? true : false : false;",
  "type Check<T extends true> = T;",
];

function origins(ts, statements, file) {
  const result = new Map();
  for (const node of statements) {
    if (!ts.isExportDeclaration(node) || !node.moduleSpecifier || !node.exportClause || !ts.isNamedExports(node.exportClause)) continue;
    const from = node.moduleSpecifier.text;
    const path = from.startsWith(".") ? posix.join(posix.dirname(file), from) : from;
    for (const item of node.exportClause.elements) {
      const kind = node.isTypeOnly || item.isTypeOnly ? "type " : "";
      result.set(item.name.text, `${kind}${path}:${item.propertyName?.text ?? item.name.text}`);
    }
  }
  return result;
}

// A declaration's private unique symbols are nominal. Give each a shared identity in the in-memory
// consumer so two declarations of the same private sentinel don't appear to be incompatible types.
function bindSymbols(ts, checker, declaration, source, { overlay, edits, errors }) {
  const privateConstants = (nodes) =>
    nodes
      .filter((n) => ts.isVariableStatement(n) && !n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      .flatMap((n) => n.declarationList.declarations);
  const expected = privateConstants(declaration.body.statements).filter((n) => n.type?.getText() === "unique symbol");
  if (!expected.length) return;
  const actual = privateConstants(source.statements).filter((n) => checker.getTypeAtLocation(n.name).flags & ts.TypeFlags.UniqueESSymbol);
  if (actual.length !== expected.length) {
    errors.push(`${source.fileName}: incompatible private symbol types`);
    return;
  }
  const aliases = actual.map((item, i) => `export type __Symbol${i} = typeof ${item.name.getText()};`);
  overlay.set(source.fileName, source.text + "\n" + aliases.join("\n"));
  for (const [i, item] of expected.entries()) {
    edits.push({ start: item.type.getStart(), end: item.type.end, value: `import("./${declaration.name.text}").__Symbol${i}` });
  }
}

/** Check an ambient bundle against a partial or complete build without writing a consumer into the codebase. */
export function compareBundle(ts, program, build, bundle) {
  const options = program.getCompilerOptions();
  const checker = program.getTypeChecker();
  const errors = [];
  const contract = join(build, "__contract.d.ts");
  const consumer = join(build, "__consumer.ts");
  const reference = ts.createSourceFile(contract, bundle, ts.ScriptTarget.Latest, true);
  const overlay = new Map();
  const edits = [];
  const lines = [...prelude];
  const labels = [];
  let modules = 0;
  for (const module of reference.statements) {
    if (!ts.isModuleDeclaration(module) || !ts.isStringLiteral(module.name) || !ts.isModuleBlock(module.body)) continue;
    modules++;
    const file = module.name.text;
    const source = program.getSourceFile(join(build, file));
    if (!source) {
      if (existsSync(join(build, file)) || existsSync(join(build, posix.dirname(file), "index.ts"))) errors.push(`Missing module ${file}`);
      continue;
    }
    bindSymbols(ts, checker, module, source, { overlay, edits, errors });
    const expected = origins(ts, module.body.statements, file);
    const actual = origins(ts, source.statements, file);
    for (const [name, from] of expected) if (actual.get(name) !== from) errors.push(`${file}: expected re-export ${name} from ${from}`);
    const names = new Set(expected.keys());
    for (const node of module.body.statements) {
      if (!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      if (ts.isVariableStatement(node)) for (const d of node.declarationList.declarations) names.add(d.name.getText());
      else if (node.name) names.add(node.name.getText());
    }
    const implementation = checker.getSymbolAtLocation(source);
    const exports = new Map(implementation ? checker.getExportsOfModule(implementation).map((s) => [s.name, s]) : []);
    for (const name of exports.keys()) if (!names.has(name)) errors.push(`${file}: unexpected export ${name}`);
    for (const name of names) {
      const symbol = exports.get(name);
      if (!symbol) {
        errors.push(`${file}: missing export ${name}`);
        continue;
      }
      const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const runtime = !!(resolved.flags & ts.SymbolFlags.Value);
      const params = runtime ? [] : (resolved.declarations?.[0]?.typeParameters?.map((t) => t.name.getText()) ?? []);
      const args = params.length ? `<${params.join(",")}>` : "";
      const type = (path) => `${runtime ? "typeof " : ""}import("${path}").${name}${args}`;
      labels[lines.length] = `${file}: ${name}`;
      lines.push(`export type Probe${lines.length}${args} = Check<Same<${type(file)}, ${type("./" + file)}>>;`);
    }
  }
  if (!modules) errors.push("No interface modules declared");
  // Apply edits backwards so source offsets remain valid.
  for (const edit of edits.sort((a, b) => b.start - a.start)) bundle = bundle.slice(0, edit.start) + edit.value + bundle.slice(edit.end);
  overlay.set(contract, bundle);
  overlay.set(consumer, lines.join("\n"));
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile;
  const slash = (path) => path.replaceAll("\\", "/");
  const virtual = new Map([...overlay].map(([path, source]) => [slash(path), source]));
  host.getSourceFile = (path, version, ...rest) =>
    virtual.has(slash(path)) ? ts.createSourceFile(path, virtual.get(slash(path)), version, true) : read(path, version, ...rest);
  const checked = ts.createProgram([...program.getRootFileNames(), contract, consumer], options, host, program);
  const probe = checked.getSourceFile(consumer);
  for (const problem of [...checked.getSyntacticDiagnostics(probe), ...checked.getSemanticDiagnostics(probe)]) {
    const label = labels[probe.getLineAndCharacterOfPosition(problem.start ?? 0).line] ?? "interface consumer";
    errors.push(`${label}: signature/type mismatch: ${ts.flattenDiagnosticMessageText(problem.messageText, " ")}`);
  }
  return errors;
}
