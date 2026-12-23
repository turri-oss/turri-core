import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import type { Language, Node, Parser } from "@vscode/tree-sitter-wasm";
import { inventory, inventoryText, type Inventory, type InventoryFile } from "./inventory.ts";
import { infrastructure } from "./infrastructure.ts";

/**
 * The map of a codebase, made by code with no model before a capture's agent reads a line of it (docs/capture.md): every
 * file sorted into application code, tests, infrastructure and the rest; each code file parsed with Tree-sitter - its definitions with their
 * signatures and lines, the code it uses and the tests that use it; and the code in the order it is built, each file
 * after the files it uses, cut into slices for writers. How many modules and functional specs capture it is the agent's
 * to decide: the map says nothing of it. It is a hint, never a gate: a file no grammar reads, or one that parses badly,
 * is listed as such for the agent to read instead.
 */

/**
 * About how many lines of code a writer - one sub-agent - captures: a slice of consecutive files in the build order.
 * Small, so its conversation stays small - every call reads it all again - and the writers, eight at a time, finish
 * together soon.
 */
export const SLICE_LINES = 1000;

export type FileKind = "code" | "test" | "infrastructure" | "other";

export interface Definition {
  /** Its name - a member's with its container's: `Parser.parse`. */
  name: string;
  kind: string;
  /** Its lines, from 1, inclusive. */
  start: number;
  end: number;
  /** Its header - the text up to its body - on one line. */
  signature: string;
}

export interface MapFile {
  /** Its path in the codebase, with `/` on every OS. */
  path: string;
  lines: number;
  kind: FileKind;
  binary: boolean;
  /** The grammar it is parsed with, for code and test code. */
  language?: string;
  /** For code and test code: parsed whole, parsed around errors, or not parsed - `why` says why. */
  parsed?: "ok" | "errors" | "no";
  why?: string;
  /** The lines it could not parse. */
  errors?: Array<[number, number]>;
  definitions?: Definition[];
  /** The code files it uses, and those that use it - code files only. */
  uses?: string[];
  usedBy?: string[];
  /** The test files that use it - code files only. */
  tests?: string[];
}

export interface CodeMap {
  root: string;
  files: MapFile[];
  lines: { code: number; test: number; infrastructure: number; other: number };
  /** The code files in the order they are built: each after the files it uses. */
  order: string[];
  /** Consecutive files of the build order, of about SLICE_LINES each: a writer's. */
  slices: Array<{ files: string[]; lines: number }>;
  /** Files that use each other in a loop, largest first: ordered by how few of the others each uses. */
  loops: Array<{ files: string[]; lines: number }>;
  /** A loop too large to order by what uses what: more than half the code, in ten files or more. */
  knot?: { files: string[]; lines: number };
}

interface Grammar {
  /** Its file in @vscode/tree-sitter-wasm's wasm folder. */
  wasm: string;
  /** The node types that define something named, with what they define. */
  defs: Record<string, string>;
  /** The node types that call or make something, with the fields that name what. */
  calls: Record<string, string[]>;
  /**
   * Whether a file names in its imports everything it uses from the codebase's other files - Python, JavaScript,
   * TypeScript: then only its imports link it to them. Otherwise - a Go package, a Java one, Ruby, C - what it calls
   * by name does too.
   */
  explicit: boolean;
}

const JS_DEFS = {
  function_declaration: "function",
  generator_function_declaration: "function",
  class_declaration: "class",
  method_definition: "method",
  variable_declarator: "function",
};
const JS_CALLS = { call_expression: ["function"], new_expression: ["constructor"] };
const EXPLICIT = { explicit: true };
const IMPLICIT = { explicit: false };
const TS_DEFS = {
  ...JS_DEFS,
  abstract_class_declaration: "class",
  interface_declaration: "interface",
  enum_declaration: "enum",
  type_alias_declaration: "type",
  internal_module: "module",
};

const GRAMMARS: Record<string, Grammar> = {
  python: { wasm: "tree-sitter-python.wasm", defs: { function_definition: "function", class_definition: "class" }, calls: { call: ["function"] }, ...EXPLICIT },
  javascript: { wasm: "tree-sitter-javascript.wasm", defs: JS_DEFS, calls: JS_CALLS, ...EXPLICIT },
  typescript: { wasm: "tree-sitter-typescript.wasm", defs: TS_DEFS, calls: JS_CALLS, ...EXPLICIT },
  tsx: { wasm: "tree-sitter-tsx.wasm", defs: TS_DEFS, calls: JS_CALLS, ...EXPLICIT },
  go: {
    wasm: "tree-sitter-go.wasm",
    defs: { function_declaration: "function", method_declaration: "method", type_spec: "type" },
    calls: { call_expression: ["function"] },
    ...IMPLICIT,
  },
  java: {
    wasm: "tree-sitter-java.wasm",
    defs: {
      class_declaration: "class",
      interface_declaration: "interface",
      enum_declaration: "enum",
      record_declaration: "record",
      annotation_type_declaration: "interface",
      method_declaration: "method",
      constructor_declaration: "constructor",
    },
    calls: { method_invocation: ["name"], object_creation_expression: ["type"] },
    ...IMPLICIT,
  },
  "c-sharp": {
    wasm: "tree-sitter-c-sharp.wasm",
    defs: {
      class_declaration: "class",
      struct_declaration: "struct",
      interface_declaration: "interface",
      enum_declaration: "enum",
      record_declaration: "record",
      method_declaration: "method",
      constructor_declaration: "constructor",
      delegate_declaration: "type",
    },
    calls: { invocation_expression: ["function"], object_creation_expression: ["type"] },
    ...IMPLICIT,
  },
  rust: {
    wasm: "tree-sitter-rust.wasm",
    defs: {
      function_item: "function",
      struct_item: "struct",
      enum_item: "enum",
      union_item: "struct",
      trait_item: "trait",
      type_item: "type",
      mod_item: "module",
      macro_definition: "macro",
      impl_item: "impl",
    },
    calls: { call_expression: ["function"], macro_invocation: ["macro"] },
    ...IMPLICIT,
  },
  ruby: {
    wasm: "tree-sitter-ruby.wasm",
    defs: { method: "method", singleton_method: "method", class: "class", module: "module" },
    calls: { call: ["method"] },
    ...IMPLICIT,
  },
  php: {
    wasm: "tree-sitter-php.wasm",
    defs: {
      function_definition: "function",
      class_declaration: "class",
      interface_declaration: "interface",
      trait_declaration: "trait",
      enum_declaration: "enum",
      method_declaration: "method",
    },
    calls: { function_call_expression: ["function"], member_call_expression: ["name"], scoped_call_expression: ["name"], object_creation_expression: [] },
    ...IMPLICIT,
  },
  cpp: {
    wasm: "tree-sitter-cpp.wasm",
    defs: { function_definition: "function", class_specifier: "class", struct_specifier: "struct", enum_specifier: "enum" },
    calls: { call_expression: ["function"] },
    ...IMPLICIT,
  },
  bash: { wasm: "tree-sitter-bash.wasm", defs: { function_definition: "function" }, calls: { command: ["name"] }, ...IMPLICIT },
  powershell: {
    wasm: "tree-sitter-powershell.wasm",
    defs: { function_statement: "function", class_statement: "class", class_method_definition: "method" },
    calls: { command: ["command_name"] },
    ...IMPLICIT,
  },
};

/** The grammar each extension is parsed with. */
const LANGUAGE_OF: Record<string, string> = {
  ".py": "python",
  ".pyi": "python",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".go": "go",
  ".java": "java",
  ".cs": "c-sharp",
  ".rs": "rust",
  ".rb": "ruby",
  ".php": "php",
  ".c": "cpp",
  ".h": "cpp",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".hh": "cpp",
  ".hxx": "cpp",
  ".sh": "bash",
  ".bash": "bash",
  ".ps1": "powershell",
  ".psm1": "powershell",
};

/** Code in a language no grammar here reads: listed as code, with its lines, for the agent to read. */
const OTHER_CODE = new Set(
  ".kt .kts .swift .scala .sc .dart .ex .exs .erl .hrl .lua .pl .pm .r .m .mm .clj .cljs .hs .ml .fs .fsx .vb .cob .cbl .cpy .pas .f .f90 .groovy .jl .zig .nim .vue .svelte .sql .tcl .awk .bat .cmd .asm .s .elm .coffee .cr .sol .astro".split(
    " ",
  ),
);

/** What defines a container whose members are named after it; what defines code that runs, whose inner definitions are its own. */
const CONTAINER_KINDS = new Set(["class", "interface", "struct", "trait", "module", "enum", "record", "impl"]);
const FUNCTION_KINDS = new Set(["function", "method", "constructor"]);
/** The node types that name something. */
const NAME_TYPES = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "property_identifier",
  "constant",
  "name",
  "simple_name",
  "function_name",
  "command_name",
  "word",
  "qualified_identifier",
  "destructor_name",
  "operator_name",
  "scoped_identifier",
]);
/** The node types that bring in what is defined elsewhere: what they name is resolved to the codebase's files, as the language would. */
const IMPORTS =
  /^(import_statement|import_from_statement|future_import_statement|import_declaration|import_spec|use_declaration|namespace_use_clause|preproc_include|using_directive|export_statement)$/;
/** The node types that extend or decorate with what is named elsewhere: every name in them is used. */
const EXTENDS = /heritage|^superclass$|^super_interfaces$|^base_class_clause$|^base_list$|^decorator$/;
/** Names too common to tell which definition they mean: a call of one links no files. */
const COMMON_NAMES = new Set(
  "get set add remove update append extend items keys values pop push map filter reduce join split format strip lower upper replace len str int float bool list dict tuple print open close read write then catch toString valueOf length has includes forEach apply call bind log error info warn debug exists isinstance super self this cls init new __init__ __call__ __str__ __repr__ __eq__ __hash__ constructor main run start stop next iter copy clear sort find index count send emit on off test setUp tearDown String Error Exception Object List Map Set Promise".split(
    " ",
  ),
);
const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|testing|e2e|[\w-]+_tests?)\//i;
const TEST_FILE = /(^test_[^/]*\.\w+$|_test\.\w+$|\.(test|spec)\.\w+$|^conftest\.py$|Tests?\.(java|cs|kt)$|_spec\.rb$)/;
/** What a test holds, whatever its language: a file named like one, without any, is code - `test_plain_file.py` may parse test plain files. */
const TEST_MARKS =
  /^\s*def test_\w*\(|^\s*(import pytest|from pytest |import unittest|from unittest )|unittest\.TestCase|^\s*(describe|it|test)\s*\(|@Test\b|^func Test[A-Z_]|#\[test\]|\[(Fact|Test|TestMethod)\]/m;
/** A package's entry files: what naming its folder brings in. */
const PACKAGE_ENTRIES = ["__init__", "index", "mod", "lib"];
/** Names many files have, which say nothing of which file they mean. */
const COMMON_STEMS = new Set([
  "__init__",
  "__main__",
  "index",
  "main",
  "mod",
  "lib",
  "init",
  "setup",
  "conftest",
  "types",
  "utils",
  "util",
  "helpers",
  "common",
  "constants",
  "config",
]);

/** Past it, or with longer lines on average, a file is not parsed: minified or generated. */
const MAX_PARSED_BYTES = 1024 * 1024;
const MAX_AVERAGE_LINE = 300;

function kindOf(file: InventoryFile, base: string): FileKind {
  const ext = posix.extname(file.path).toLowerCase();
  if (TEST_PATH.test(file.path)) return "test";
  const isCode = !file.binary && (LANGUAGE_OF[ext] !== undefined || OTHER_CODE.has(ext));
  if (TEST_FILE.test(posix.basename(file.path))) {
    if (!isCode) return "test";
    try {
      return TEST_MARKS.test(readFileSync(join(base, ...file.path.split("/")), "utf8")) ? "test" : "code";
    } catch {
      return "test";
    }
  }
  return isCode ? "code" : "other";
}

let parsing: Promise<{ parser: Parser; load: (language: string) => Promise<Language> }> | undefined;

/** Tree-sitter, loaded once and only when a map is made: its runtime and grammars are WebAssembly, the same on every OS. */
function treeSitter() {
  parsing ??= (async () => {
    const require = createRequire(import.meta.url);
    const main = require.resolve("@vscode/tree-sitter-wasm");
    const ts = require("@vscode/tree-sitter-wasm") as typeof import("@vscode/tree-sitter-wasm");
    const wasmDir = dirname(main);
    await ts.Parser.init({ locateFile: (file: string) => join(wasmDir, file) });
    const loaded = new Map<string, Promise<Language>>();
    return {
      parser: new ts.Parser(),
      load: (language: string) => {
        let grammar = loaded.get(language);
        if (grammar === undefined) {
          grammar = ts.Language.load(join(wasmDir, GRAMMARS[language]!.wasm));
          loaded.set(language, grammar);
        }
        return grammar;
      },
    };
  })();
  return parsing;
}

/** The rightmost name in a node: `a.b.c()` calls `c`. */
function lastName(node: Node, depth = 0): string | undefined {
  if (NAME_TYPES.has(node.type) && node.namedChildCount === 0) return node.text;
  if (depth > 6) return undefined;
  for (let at = node.namedChildCount - 1; at >= 0; at -= 1) {
    const found = lastName(node.namedChild(at)!, depth + 1);
    if (found !== undefined) return found;
  }
  return NAME_TYPES.has(node.type) ? node.text : undefined;
}

function namesIn(node: Node, into: Set<string>, limit = 64): void {
  const stack = [node];
  let seen = 0;
  while (stack.length > 0 && seen < limit) {
    const at = stack.pop()!;
    if (NAME_TYPES.has(at.type) && at.namedChildCount === 0) {
      into.add(at.text);
      seen += 1;
    } else for (const child of at.namedChildren) if (child !== null) stack.push(child);
  }
}

/** The name a definition gives: its `name` field; a C function's, deep in its declarator; else its first name. */
function definedName(node: Node): string | undefined {
  const named = node.childForFieldName("name");
  if (named !== null) return named.text;
  if (node.type === "impl_item") return node.childForFieldName("type")?.text;
  let declarator = node.childForFieldName("declarator");
  for (let depth = 0; declarator !== null && depth < 8; depth += 1) {
    if (NAME_TYPES.has(declarator.type)) return declarator.text;
    declarator = declarator.childForFieldName("declarator") ?? declarator.namedChildren.find((child) => child !== null && NAME_TYPES.has(child.type)) ?? null;
  }
  return node.namedChildren.find((child) => child !== null && NAME_TYPES.has(child.type))?.text;
}

const FUNCTION_VALUES = new Set(["arrow_function", "function_expression", "function", "generator_function", "class"]);

function signatureOf(node: Node): string {
  const value = node.type === "variable_declarator" ? node.childForFieldName("value") : null;
  const body = (value ?? node).childForFieldName("body");
  const text = node.text;
  const cut = body !== null ? text.lastIndexOf(body.text) : -1;
  const head = (cut > 0 ? text.slice(0, cut) : text.split("\n")[0]!).replace(/\s+/g, " ").trim();
  const trimmed = head.replace(/\s*(\{|:|=>)\s*$/, "").trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 199)}…` : trimmed;
}

interface Parsed {
  definitions: Definition[];
  /** The names it uses: what it calls by name, makes, imports, extends and types with. */
  uses: Set<string>;
  /** What it calls on something - `token.parse()`: a member of that name is meant, or - on a module, `calc_lib.sum()` - its definition. */
  members: Array<{ on: string; name: string }>;
  /** Its imports: what each names - a path, a module, a package; `fallback` when none of those is the codebase's - and the names it brings in. */
  imports: Array<{ targets: string[]; fallback?: string; names: Set<string> }>;
  errors: Array<[number, number]>;
}

/** A callee that is a member of something: `a.b`, `a->b`, `a::b` is not - a path names a definition. */
const MEMBER_ACCESS = /^(attribute|member_expression|selector_expression|field_expression|member_access_expression)$/;
/** The fields that hold what a member is called on. */
const RECEIVER_FIELDS = ["object", "operand", "value", "receiver", "expression", "argument"];

function lineOf(row: number): number {
  return row + 1;
}

function endLine(node: Node): number {
  return node.endPosition.column === 0 && node.endPosition.row > node.startPosition.row ? node.endPosition.row : node.endPosition.row + 1;
}

/** One file's definitions and the names it uses, from its syntax tree. */
function readTree(root: Node, grammar: Grammar): Parsed {
  const definitions: Definition[] = [];
  const uses = new Set<string>();
  const members: Parsed["members"] = [];
  const imports: Parsed["imports"] = [];
  const errors: Array<[number, number]> = [];
  const visit = (node: Node, container: string | undefined, inFunction: boolean): void => {
    let innerContainer = container;
    let innerFunction = inFunction;
    const defines = grammar.defs[node.type];
    const isDefinition =
      defines !== undefined &&
      (node.type !== "variable_declarator" || FUNCTION_VALUES.has(node.childForFieldName("value")?.type ?? "")) &&
      (!/_specifier$/.test(node.type) || node.childForFieldName("body") !== null);
    if (isDefinition) {
      const name = definedName(node);
      if (name !== undefined && !inFunction) {
        const kind = defines === "function" && container !== undefined ? "method" : defines;
        const shown = container !== undefined && kind !== "impl" ? `${container}.${name}` : name;
        // A decorated Python definition starts at its first decorator.
        const from = node.parent?.type === "decorated_definition" ? node.parent : node;
        if (kind !== "impl") definitions.push({ name: shown, kind, start: lineOf(from.startPosition.row), end: endLine(node), signature: signatureOf(node) });
        if (CONTAINER_KINDS.has(defines)) innerContainer = shown;
      }
      if (FUNCTION_KINDS.has(defines) || (defines === "function" && node.type === "variable_declarator")) innerFunction = true;
      if (node.type === "class_definition") {
        const bases = node.childForFieldName("superclasses");
        if (bases !== null) namesIn(bases, uses);
      }
    }
    const fields = grammar.calls[node.type];
    if (fields !== undefined) {
      const target = fields.map((field) => node.childForFieldName(field)).find((child) => child !== null) ?? node.namedChild(0);
      const name = target !== null ? lastName(target) : undefined;
      // Called on something - `loaders.open_from()`, `token.parse()`, `obj.method()` in Java or Ruby: the name is a member's,
      // and what it is called on may name a definition or a file.
      const receiver = MEMBER_ACCESS.test(target?.type ?? "") ? target! : node;
      const on = RECEIVER_FIELDS.map((field) => receiver.childForFieldName(field)).find((child) => child !== null);
      if (name !== undefined && on !== undefined) {
        const first = on.namedChildCount === 0 ? on : on.namedChild(0);
        const receiver = first !== null && NAME_TYPES.has(first.type) ? first.text : "";
        if (members.length < 5000) members.push({ on: receiver, name });
      } else if (name !== undefined) uses.add(name);
    } else if (node.type === "type_identifier") {
      uses.add(node.text);
    } else if (IMPORTS.test(node.type) && (node.type !== "export_statement" || node.childForFieldName("source") !== null)) {
      const names = new Set<string>();
      namesIn(node, names);
      imports.push({ ...importTargets(node), names });
      return;
    } else if (EXTENDS.test(node.type)) {
      namesIn(node, uses);
      return;
    }
    for (const child of node.namedChildren) if (child !== null) visit(child, innerContainer, innerFunction);
  };
  visit(root, undefined, false);
  // What it could not parse: the errors and the tokens it took as missing - anonymous ones among them - down the branches that hold them.
  const stack = root.hasError ? [root] : [];
  while (stack.length > 0 && errors.length < 50) {
    const at = stack.pop()!;
    if (at.type === "ERROR" || at.isMissing) errors.push([lineOf(at.startPosition.row), endLine(at)]);
    else for (const child of at.children) if (child !== null && (child.hasError || child.isMissing)) stack.push(child);
  }
  return { definitions, uses, members, imports, errors: mergeRanges(errors) };
}

const STRINGS = new Set(["string", "string_literal", "interpreted_string_literal", "raw_string_literal", "system_lib_string"]);

/**
 * What an import names, as written: `./format`, `.loaders`, `plain_parser.loaders`, `crate::store::db`,
 * `github.com/acme/app/store`, `com.acme.Store`, `App\Models\User` - resolved to files by resolveImport.
 */
function importTargets(node: Node): { targets: string[]; fallback?: string } {
  const targets: string[] = [];
  let fallback: string | undefined;
  const stack = [node];
  while (stack.length > 0) {
    const at = stack.pop()!;
    if (STRINGS.has(at.type)) {
      if (at.type !== "system_lib_string") targets.push(at.text.replace(/^[a-z]*['"`<]+|['"`>]+$/gi, ""));
    } else for (const child of at.namedChildren) if (child !== null) stack.push(child);
  }
  if (node.type === "import_from_statement") {
    const module = node.childForFieldName("module_name")?.text ?? "";
    // `from pkg import loaders, open_from`: each name may be a module of the package - else it is the package's.
    const separator = /^\.+$/.test(module) ? "" : ".";
    for (const name of node.childrenForFieldName("name")) if (name !== null) targets.push(`${module}${separator}${name.text.split(" ")[0]}`);
    if (module !== "" && !/^\.+$/.test(module)) fallback = module;
  } else if (node.type === "import_statement" && targets.length === 0) {
    for (const child of node.namedChildren) if (child !== null && /dotted_name|aliased_import/.test(child.type)) targets.push(child.text.split(" ")[0]!);
  } else if (node.type === "use_declaration") {
    targets.push((node.childForFieldName("argument")?.text ?? "").replace(/::\{[\s\S]*$/, "").replace(/\s+as\s+\w+$/, ""));
  } else if (node.type === "import_declaration" && targets.length === 0) {
    targets.push(
      node.text
        .replace(/^import\s+(static\s+)?/, "")
        .replace(/[;\s]/g, "")
        .replace(/\.\*$/, ""),
    );
  } else if (node.type === "namespace_use_clause") {
    targets.push(node.text.split(/\s+as\s+/)[0]!.trim());
  }
  return { targets: targets.filter((targetPath) => targetPath !== ""), ...(fallback !== undefined ? { fallback } : {}) };
}

/** A path with its extension taken off: `src/a/b.ts` - `src/a/b`. */
function withoutExtension(path: string): string {
  return path.replace(/\.[^./]+$/, "");
}

/**
 * The files of the codebase an import names: a relative path from the importing file, a Python module (`.loaders`,
 * `pkg.loaders`), a Rust or PHP path, a Go package's folder - a package naming its entry file, `__init__.py`, `index.ts`
 * - or none, for a library's.
 */
function importResolver(code: string[]): (targetPath: string, from: string) => string[] {
  const byBase = new Map<string, string[]>();
  const byFolder = new Map<string, string[]>();
  for (const path of code) {
    const key = withoutExtension(path).toLowerCase();
    byBase.set(key, [...(byBase.get(key) ?? []), path]);
    byFolder.set(posix.dirname(path).toLowerCase(), [...(byFolder.get(posix.dirname(path).toLowerCase()) ?? []), path]);
  }
  const at = (path: string): string[] => {
    const key = withoutExtension(posix.normalize(path)).toLowerCase();
    const exact = byBase.get(key) ?? byBase.get(posix.normalize(path).toLowerCase());
    if (exact !== undefined) return exact;
    for (const entry of PACKAGE_ENTRIES) {
      const found = byBase.get(`${key}/${entry}`);
      if (found !== undefined) return found;
    }
    // A Go package: its folder's files.
    const folder = byFolder.get(key);
    return folder !== undefined && folder.every((file) => file.endsWith(".go")) ? folder.slice(0, 20) : [];
  };
  const ending = (tail: string): string[] => {
    const key = tail.toLowerCase().replace(/^\/+/, "");
    if (key === "") return [];
    const found = new Set<string>();
    for (const [base, paths] of byBase) {
      if (base === key || base.endsWith(`/${key}`) || PACKAGE_ENTRIES.some((entry) => base === `${key}/${entry}` || base.endsWith(`/${key}/${entry}`)))
        for (const path of paths) found.add(path);
    }
    for (const [folder, paths] of byFolder)
      if ((folder === key || folder.endsWith(`/${key}`)) && paths.every((file) => file.endsWith(".go"))) for (const path of paths) found.add(path);
    return found.size <= 20 ? [...found] : [];
  };
  return (targetPath, from) => {
    const dir = posix.dirname(from);
    if (targetPath.startsWith("./") || targetPath.startsWith("../") || targetPath === "." || targetPath === "..") return at(posix.join(dir, targetPath));
    const dots = /^\.+/.exec(targetPath)?.[0].length ?? 0;
    if (dots > 0) {
      let parent = dir;
      for (let up = 1; up < dots; up += 1) parent = posix.dirname(parent);
      return at(posix.join(parent, targetPath.slice(dots).replace(/\./g, "/")));
    }
    const rust = /^(crate|super|self)::/.exec(targetPath);
    const path = targetPath
      .replace(/^(crate|self)::/, "")
      .replace(/^super::/, "../")
      .replace(/::|\\/g, "/")
      .replace(/^([\w-]+(\.[\w-]+)+)$/, (dotted) => (/\.(js|ts|py|go|rb|php|h|hpp|rs)$/.test(dotted) ? dotted : dotted.replace(/\./g, "/")));
    if (rust?.[1] === "super" || rust?.[1] === "self") return at(posix.join(dir, path));
    // An item named after its module - `pkg.loaders.open_from`, `com.acme.Store` - drops its last segments in turn.
    const segments = path.split("/");
    for (let keep = segments.length; keep > 0 && keep >= segments.length - 2; keep -= 1) {
      const found = ending(segments.slice(0, keep).join("/"));
      if (found.length > 0) return found;
    }
    return [];
  };
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function stemOf(path: string): string {
  return posix.basename(path).replace(/\.[^.]+$/, "");
}

/** What a test file's name says it tests: `test_loaders.py`, `loaders_test.go`, `loaders.spec.ts`, `LoadersTest.java` - `loaders`. */
function testedStem(path: string): string {
  return stemOf(path)
    .replace(/^test_/, "")
    .replace(/(_test|\.test|\.spec|_spec|Tests?)$/, "")
    .toLowerCase();
}

function sourceToParse(base: string, file: MapFile): { language: string; text: string } | undefined {
  if (file.kind === "other") return undefined;
  const language = LANGUAGE_OF[posix.extname(file.path).toLowerCase()];
  if (language === undefined) {
    if (file.kind === "code") Object.assign(file, { parsed: "no", why: "no grammar for its language" });
    return undefined;
  }
  file.language = language;
  let text: string;
  try {
    text = readFileSync(join(base, ...file.path.split("/")), "utf8");
  } catch {
    Object.assign(file, { parsed: "no", why: "unreadable" });
    return undefined;
  }
  if (Buffer.byteLength(text) > MAX_PARSED_BYTES || (file.lines > 0 && text.length / file.lines > MAX_AVERAGE_LINE)) {
    Object.assign(file, { parsed: "no", why: "too large or minified" });
    return undefined;
  }
  return { language, text };
}

/** Annotate the map files and keep the syntax needed to link both code and tests. */
async function parseFiles(base: string, files: MapFile[]): Promise<Map<string, Parsed>> {
  const parsed = new Map<string, Parsed>();
  const { parser, load } = await treeSitter();
  for (const file of files) {
    const source = sourceToParse(base, file);
    if (source === undefined) continue;
    const { language, text } = source;
    parser.setLanguage(await load(language));
    const tree = parser.parse(text);
    if (tree === null) {
      Object.assign(file, { parsed: "no", why: "the parser gave up" });
      continue;
    }
    try {
      const read = readTree(tree.rootNode, GRAMMARS[language]!);
      parsed.set(file.path, read);
      file.parsed = read.errors.length > 0 ? "errors" : "ok";
      if (read.errors.length > 0) file.errors = read.errors;
      if (file.kind === "code") file.definitions = read.definitions;
    } finally {
      tree.delete();
    }
  }
  return parsed;
}

type LinkedFiles = (file: MapFile) => Set<string>;

/** Resolve a file's imports and, where imports are implicit, the names it uses. */
function dependencyResolver(code: MapFile[], parsed: Map<string, Parsed>): LinkedFiles {
  // Which code files define each name - and, apart, each member's: for the languages whose files use what they do not import.
  const definers = new Map<string, Set<string>>();
  const memberDefiners = new Map<string, Set<string>>();
  const addDefiner = (index: Map<string, Set<string>>, name: string, path: string) => {
    const set = index.get(name) ?? new Set<string>();
    set.add(path);
    index.set(name, set);
  };
  for (const file of code) {
    for (const definition of file.definitions ?? []) {
      const name = definition.name.split(".").at(-1)!;
      addDefiner(definers, name, file.path);
      if (definition.name.includes(".")) addDefiner(memberDefiners, name, file.path);
    }
  }
  const resolveImport = importResolver(code.map((file) => file.path));
  return ({ path, language }) => {
    const found = new Set<string>();
    const own = parsed.get(path);
    if (own === undefined || language === undefined) return found;
    const imported = new Set<string>();
    for (const group of own.imports) {
      let resolved = group.targets.flatMap((targetPath) => resolveImport(targetPath, path));
      if (resolved.length === 0 && group.fallback !== undefined) resolved = resolveImport(group.fallback, path);
      for (const other of resolved) if (other !== path) found.add(other);
      for (const name of group.names) imported.add(name);
    }
    if (GRAMMARS[language]!.explicit) return found;
    const ownNames = new Set(own.definitions.map((definition) => definition.name.split(".").at(-1)!));
    const link = (names: Iterable<string>, index: Map<string, Set<string>>) => {
      for (const name of names) {
        if (COMMON_NAMES.has(name) || name.length < 2 || ownNames.has(name)) continue;
        const at = index.get(name);
        if (at === undefined || at.size > 3) continue;
        for (const other of at) if (other !== path) found.add(other);
      }
    };
    link(own.uses, definers);
    link(
      own.members.map((member) => member.name),
      memberDefiners,
    );
    // Called on a type or an import - `Store.open()`, `store.Open()` - not on a variable: that name is a definition of the codebase's.
    link(
      own.members.filter((member) => imported.has(member.on) || /^[A-Z]/.test(member.on)).flatMap((member) => [member.on, member.name]),
      definers,
    );
    return found;
  };
}

/** A test also counts for the file it names, if the name singles one out. */
function testsByCodeFile(code: MapFile[], files: MapFile[], linked: LinkedFiles): Map<string, Set<string>> {
  const byStem = new Map<string, string[]>();
  for (const file of code) {
    const stem = stemOf(file.path).toLowerCase();
    if (!COMMON_STEMS.has(stem)) byStem.set(stem, [...(byStem.get(stem) ?? []), file.path]);
  }
  const testsOf = new Map<string, Set<string>>();
  for (const file of files.filter((each) => each.kind === "test")) {
    const tested = linked(file);
    const named = byStem.get(testedStem(file.path));
    if (named !== undefined && named.length === 1) tested.add(named[0]!);
    for (const path of tested) testsOf.set(path, (testsOf.get(path) ?? new Set()).add(file.path));
  }
  return testsOf;
}

// Inferred links (such as a method sharing a name with a shell command) are hints for
// writers, not grounds to copy a file into the base. Use only explicit local imports here.
function classifyTools(base: string, files: MapFile[], parsed: Map<string, Parsed>) {
  const sources = files.filter((file) => file.kind === "code").map((file) => file.path);
  const resolveImport = importResolver(sources);
  const imports = new Map<string, Set<string>>();
  for (const path of sources) {
    const targets = parsed.get(path)?.imports.flatMap((group) => group.targets) ?? [];
    imports.set(path, new Set(targets.filter((name) => name.startsWith(".")).flatMap((name) => resolveImport(name, path))));
  }
  const tooling = infrastructure(base, files, imports);
  for (const file of files) {
    if (!tooling.has(file.path)) continue;
    file.kind = "infrastructure";
    delete file.definitions;
  }
}

/** The map of the codebase at `root`, leaving out what `exclude` names - the capture's own folder above all. */
export async function mapCodebase(root: string, exclude: string[] = []): Promise<CodeMap> {
  const base = resolve(root);
  const inv: Inventory = inventory(base, exclude);
  const files: MapFile[] = inv.files.map((file) => ({ path: file.path, lines: file.lines, kind: kindOf(file, base), binary: file.binary }));
  const parsed = await parseFiles(base, files);
  classifyTools(base, files, parsed);
  const code = files.filter((file) => file.kind === "code");
  const linked = dependencyResolver(code, parsed);
  const uses = new Map<string, Set<string>>();
  for (const file of code) uses.set(file.path, linked(file));
  const testsOf = testsByCodeFile(code, files, linked);
  for (const file of code) {
    file.uses = [...uses.get(file.path)!].sort();
    file.usedBy = code.filter((other) => uses.get(other.path)!.has(file.path)).map((other) => other.path);
    file.tests = [...(testsOf.get(file.path) ?? [])].sort();
  }

  const linesOf = new Map(code.map((file) => [file.path, file.lines]));
  const { order, loops, knot } = buildOrder(code, uses, linesOf);
  const slices = proposeSlices(order, linesOf);
  const sum = (kind: FileKind) => files.filter((file) => file.kind === kind).reduce((total, file) => total + file.lines, 0);
  return {
    root: base,
    files,
    lines: { code: sum("code"), test: sum("test"), infrastructure: sum("infrastructure"), other: sum("other") },
    order,
    slices,
    loops,
    ...(knot !== undefined ? { knot } : {}),
  };
}

/**
 * The code in the order it is built: each file after the files it uses - files that use each other in a loop together -
 * reached from what nothing uses, the files under it kept near. A file no grammar read follows the last file of its folder.
 */
function buildOrder(
  code: MapFile[],
  uses: Map<string, Set<string>>,
  linesOf: Map<string, number>,
): { order: string[]; loops: CodeMap["loops"]; knot?: CodeMap["knot"] } {
  const readable = code
    .filter((file) => file.parsed !== "no")
    .map((file) => file.path)
    .sort();
  // Tarjan's strongly connected components: the loops.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  const connect = (path: string) => {
    index.set(path, counter);
    low.set(path, counter);
    counter += 1;
    stack.push(path);
    onStack.add(path);
    for (const next of [...(uses.get(path) ?? [])].sort()) {
      if (!index.has(next)) {
        connect(next);
        low.set(path, Math.min(low.get(path)!, low.get(next)!));
      } else if (onStack.has(next)) low.set(path, Math.min(low.get(path)!, index.get(next)!));
    }
    if (low.get(path) === index.get(path)) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== path);
      components.push(loopOrder(component, uses));
    }
  };
  for (const path of readable) if (!index.has(path)) connect(path);
  const componentOf = new Map<string, number>();
  components.forEach((component, at) => component.forEach((path) => componentOf.set(path, at)));
  const dependsOn = components.map(() => new Set<number>());
  const dependedOn = components.map(() => 0);
  for (const path of readable) {
    for (const next of uses.get(path) ?? []) {
      const from = componentOf.get(path)!;
      const to = componentOf.get(next);
      if (to === undefined || to === from || dependsOn[from]!.has(to)) continue;
      dependsOn[from]!.add(to);
      dependedOn[to]! += 1;
    }
  }
  const first = (at: number) => components[at]![0]!;
  const order: string[] = [];
  const placed = new Set<number>();
  const place = (at: number) => {
    if (placed.has(at)) return;
    placed.add(at);
    for (const next of [...dependsOn[at]!].sort((a, b) => first(a).localeCompare(first(b)))) place(next);
    order.push(...components[at]!);
  };
  const roots = components.map((_, at) => at).filter((at) => dependedOn[at] === 0);
  for (const at of roots.sort((a, b) => first(a).localeCompare(first(b)))) place(at);
  for (let at = 0; at < components.length; at += 1) place(at);
  for (const file of code.filter((each) => each.parsed === "no").sort((a, b) => a.path.localeCompare(b.path))) {
    const folder = posix.dirname(file.path);
    const last = order.findLastIndex((path) => posix.dirname(path) === folder);
    order.splice(last === -1 ? order.length : last + 1, 0, file.path);
  }
  const total = code.reduce((sum, file) => sum + file.lines, 0);
  const loops = components
    .filter((component) => component.length > 1)
    .map((component) => ({ files: component, lines: component.reduce((sum, path) => sum + (linesOf.get(path) ?? 0), 0) }))
    .sort((a, b) => b.lines - a.lines);
  const largest = loops[0];
  return { order, loops, ...(largest !== undefined && largest.files.length >= 10 && largest.lines * 2 > total ? { knot: largest } : {}) };
}

/** Files that use each other in a loop, in an order still: first the one using fewest of the others not yet placed. */
function loopOrder(component: string[], uses: Map<string, Set<string>>): string[] {
  const left = new Set(component);
  const order: string[] = [];
  while (left.size > 0) {
    const waiting = (path: string) => [...(uses.get(path) ?? [])].filter((other) => left.has(other) && other !== path).length;
    const next = [...left].sort((a, b) => waiting(a) - waiting(b) || a.localeCompare(b))[0]!;
    order.push(next);
    left.delete(next);
  }
  return order;
}

/** The build order cut at file boundaries into slices of about SLICE_LINES: a writer's each - a larger file one alone. */
function proposeSlices(order: string[], linesOf: Map<string, number>): CodeMap["slices"] {
  const slices: CodeMap["slices"] = [];
  let current: CodeMap["slices"][number] = { files: [], lines: 0 };
  for (const path of order) {
    const lines = linesOf.get(path) ?? 0;
    if (current.files.length > 0 && current.lines + lines > SLICE_LINES * 1.15) {
      slices.push(current);
      current = { files: [], lines: 0 };
    }
    current.files.push(path);
    current.lines += lines;
  }
  if (current.files.length > 0) slices.push(current);
  return slices;
}

/** A number with thousands grouped: 46,470. */
function n(value: number): string {
  return value.toLocaleString("en-GB");
}

/** So many of a thing: `1 file`, `2 files`. */
function count(value: number, thing: string): string {
  return `${n(value)} ${thing}${value === 1 ? "" : "s"}`;
}

/** The build order, slice by slice: every file of each in `full`, else the first few. */
function orderText(map: CodeMap, full: boolean): string[] {
  const byPath = new Map(map.files.map((file) => [file.path, file]));
  const shown = (path: string) => {
    const file = byPath.get(path)!;
    return `${path} (${n(file.lines)}${file.parsed === "no" ? ", not parsed" : ""})`;
  };
  return map.slices.map((slice, at) => {
    const files = full || slice.files.length <= 8 ? slice.files.map(shown) : [...slice.files.slice(0, 6).map(shown), `… ${slice.files.length - 6} more`];
    return `- slice ${at + 1}, ~${n(slice.lines)} lines: ${files.join(", ")}`;
  });
}

/**
 * The map's summary, for the brief: the counts, what was not read, the build order in slices - a few files a slice,
 * every one in `full` - and the files that are not code.
 */
export function mapSummary(map: CodeMap, full = false): string {
  const code = map.files.filter((file) => file.kind === "code");
  const notParsed = code.filter((file) => file.parsed === "no");
  const withErrors = code.filter((file) => file.parsed === "errors");
  const definitions = code.reduce((sum, file) => sum + (file.definitions?.length ?? 0), 0);
  const tests = map.files.filter((file) => file.kind === "test");
  const tooling = map.files.filter((file) => file.kind === "infrastructure");
  const lines = [
    `Code: ${count(code.length, "file")}, ${count(map.lines.code, "line")}, ${count(definitions, "definition")}. Tests: ${count(tests.length, "file")}, ${count(map.lines.test, "line")}. Not code: ${count(map.files.length - code.length - tests.length - tooling.length, "file")}, ${count(map.lines.other, "line")}.`,
  ];
  if (tooling.length) lines.push(`Development infrastructure (${count(map.lines.infrastructure, "line")}): ${tooling.map((file) => file.path).join(", ")}.`);
  if (notParsed.length > 0)
    lines.push(`Not parsed - read these yourself or have a sub-agent read them: ${notParsed.map((file) => `${file.path} (${file.why})`).join(", ")}.`);
  if (withErrors.length > 0)
    lines.push(`Parsed around errors, the lines it could not read listed in the map: ${withErrors.map((file) => file.path).join(", ")}.`);
  if (map.knot !== undefined) {
    lines.push(
      `A knot: ${n(map.knot.files.length)} files, ${n(map.knot.lines)} lines - more than half the code - all use each other, so the order below cannot come from what uses what. Order those by the software's entry points instead: each command, route or export, and what it reaches.`,
    );
  } else if (map.loops.length > 0) {
    const shown = map.loops.slice(0, 5).map((loop) => loop.files.join(", "));
    lines.push(
      `Files that use each other in a loop - ordered by how few of the others each uses; settle their order by what is built first: ${shown.join("; ")}${map.loops.length > 5 ? `; and ${map.loops.length - 5} more loops` : ""}.`,
    );
  }
  lines.push("", "The build order - each file after the files it uses - cut into slices for writers, if you have them:", ...orderText(map, full));
  const others = map.files.filter((file) => file.kind === "other");
  if (others.length > 0) {
    const inv: Inventory = {
      root: map.root,
      files: others.map((file) => ({ path: file.path, lines: file.lines, binary: file.binary })),
      folders: [],
      lines: map.lines.other,
    };
    const folders = new Map<string, { path: string; files: number; lines: number }>();
    for (const file of inv.files) {
      for (let dir = posix.dirname(file.path); dir !== "."; dir = posix.dirname(dir)) {
        const folder = folders.get(dir) ?? { path: dir, files: 0, lines: 0 };
        folder.files += 1;
        folder.lines += file.lines;
        folders.set(dir, folder);
      }
    }
    inv.folders = [...folders.values()].sort((a, b) => a.path.localeCompare(b.path));
    // Where they go is the brief's to say: a base folder, or - in a project that builds into the codebase - where they are.
    lines.push(
      "",
      "The files that are not code nor tests - what the software reads as it runs among them:",
      inventoryText(inv).split("\n").slice(2).join("\n"),
    );
  }
  return lines.join("\n");
}

/** The whole map as the agents read it: the summary, then every code file with its definitions, links and tests. */
export function mapText(map: CodeMap): string {
  const lines = [`# The map of ${map.root}`, "", "Made by code, with no model: a hint, never the truth - a call made by name at runtime is not seen.", ""];
  const code = map.files.filter((file) => file.kind === "code");
  lines.push(mapSummary(map, true));
  const unused = code.filter((file) => (file.usedBy ?? []).length === 0).map((file) => file.path);
  if (unused.length > 0) lines.push("", `Used by no other code - entry points, code a framework calls, or dead code: ${unused.join(", ")}.`);
  lines.push("", "## Code files, in build order", "");
  const byPath = new Map(code.map((file) => [file.path, file]));
  for (const path of map.order) {
    const file = byPath.get(path)!;
    const facts = [
      `${n(file.lines)} lines`,
      file.language ?? "no grammar",
      file.parsed === "no" ? `not parsed: ${file.why}` : undefined,
      file.errors !== undefined
        ? `could not parse lines ${file.errors.map(([start, end]) => (start === end ? `${start}` : `${start}-${end}`)).join(", ")}`
        : undefined,
    ].filter((fact) => fact !== undefined);
    lines.push(`### ${path} - ${facts.join(", ")}`);
    if ((file.uses ?? []).length > 0) lines.push(`uses: ${file.uses!.join(", ")}`);
    if ((file.usedBy ?? []).length > 0) lines.push(`used by: ${file.usedBy!.join(", ")}`);
    if ((file.tests ?? []).length > 0) lines.push(`tests: ${file.tests!.join(", ")}`);
    for (const definition of file.definitions ?? []) lines.push(`- ${definition.start}-${definition.end} ${definition.kind} ${definition.signature}`);
    lines.push("");
  }
  return lines.join("\n");
}

interface Range {
  start: number;
  end: number;
}

/** Every `path` and `path:start-end` a text names, by the codebase's code files: what it accounts for. */
export function namedRanges(text: string, map: CodeMap): Map<string, Range[]> {
  const code = new Map(map.files.filter((file) => file.kind === "code").map((file) => [file.path, file]));
  const ranges = new Map<string, Range[]>();
  const rootPrefix = `${map.root.split("\\").join("/")}/`;
  // A path the agent was given on Windows has backslashes: read as the codebase's names are, with /.
  for (const match of text.matchAll(/([\w./\\@+-]+\.[A-Za-z0-9]+)(?::(\d+)(?:\s*-\s*(\d+))?)?/g)) {
    let path = match[1]!.split("\\").join("/").replace(/^\.\//, "");
    if (path.startsWith(rootPrefix)) path = path.slice(rootPrefix.length);
    // A path in a copy of the codebase - a writer's - ends with the codebase's own.
    if (!code.has(path)) path = [...code.keys()].filter((known) => path.endsWith(`/${known}`)).sort((a, b) => b.length - a.length)[0] ?? path;
    const file = code.get(path);
    if (file === undefined) continue;
    const start = match[2] !== undefined ? Number(match[2]) : 1;
    const end = match[3] !== undefined ? Number(match[3]) : match[2] !== undefined ? start : Math.max(1, file.lines);
    ranges.set(path, [...(ranges.get(path) ?? []), { start: Math.min(start, end), end: Math.max(start, end) }]);
  }
  return ranges;
}

function covered(ranges: Range[] | undefined, start: number, end: number): number {
  if (ranges === undefined) return 0;
  let lines = 0;
  for (let line = start; line <= end; line += 1) if (ranges.some((range) => range.start <= line && line <= range.end)) lines += 1;
  return lines;
}

/** The stretches of a file no range covers. */
function gaps(ranges: Range[] | undefined, lines: number): Range[] {
  const found: Range[] = [];
  let open: number | undefined;
  for (let line = 1; line <= lines + 1; line += 1) {
    const inside = line > lines || (ranges ?? []).some((range) => range.start <= line && line <= range.end);
    if (!inside && open === undefined) open = line;
    if (inside && open !== undefined) {
      found.push({ start: open, end: line - 1 });
      open = undefined;
    }
  }
  return found;
}

/** How much of the code a text accounts for, and what it leaves: the definitions - or, in a file with none, the lines. */
export function accountedFor(text: string, map: CodeMap, limit = 80): { lines: number; total: number; missing: string[]; more: number } {
  const ranges = namedRanges(text, map);
  const missing: string[] = [];
  let lines = 0;
  let total = 0;
  for (const path of map.order) {
    const file = map.files.find((each) => each.path === path)!;
    total += file.lines;
    lines += covered(ranges.get(path), 1, file.lines);
    const definitions = file.definitions ?? [];
    const uncited = definitions.filter((definition) => covered(ranges.get(path), definition.start, definition.end) === 0);
    if (definitions.length > 0) {
      if (uncited.length > 0) missing.push(`${path}: ${uncited.map((definition) => `${definition.name} (${definition.start}-${definition.end})`).join(", ")}`);
    } else {
      const left = gaps(ranges.get(path), file.lines).filter((gap) => gap.end - gap.start >= 4);
      if (left.length > 0) missing.push(`${path}: lines ${left.map((gap) => `${gap.start}-${gap.end}`).join(", ")}`);
    }
  }
  return { lines, total, missing: missing.slice(0, limit), more: Math.max(0, missing.length - limit) };
}
