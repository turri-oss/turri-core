import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { IMPORT_DIRECTIVE, keptForParse, PLAIN_SOURCE_FILE_EXTENSION, plainFileParser, readPlainSourceMetadata, REQUIRES_DIRECTIVE, withParseCache, type ParseOptions } from "../plain/parser.ts";
import { getFrids } from "../plain/spec.ts";
import { readProjectConfig } from "../config.ts";
import { isStdlibModule } from "../plain/stdlib.ts";
import { FUNC_ID_KEY, loadFrontmatter } from "../plain/test-plain-file.ts";
import { buildDirUnder, isWithin, modulesRoot, projectDirOf, resolveTemplateDirs } from "./paths.ts";
import { buildIntoOf } from "./place.ts";

/**
 * A module's requires chain and a project's build order, from its .plain files alone - kept apart from what builds the
 * chain's codebases, so what only reads ***plain (the parser's entry) loads none of the harness.
 */

export interface ChainEntry {
  moduleName: string;
  plainFile: string;
  buildDir: string;
  /** The module whose code is copied in before this one is built. */
  requires: string | null;
  funcIds: string[];
}

/** A required module's file: the first template folder that has it. */
export function locateModule(moduleName: string, templateDirs: string[]): string {
  for (const dir of templateDirs) {
    const candidate = join(dir, moduleName + PLAIN_SOURCE_FILE_EXTENSION);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Required module '${moduleName}' not found in: ${templateDirs.join(", ")}`);
}

/**
 * The chain to build, bottom first.
 *
 * Depth-first, post-order: everything a module requires is listed before the module
 * itself. The parser has already rejected circular requires, and a module reached twice is
 * emitted once.
 */
export function resolveRequiresChain(
  plainFile: string,
  templateDirs: string[] = [],
  buildRoot?: string,
  /** Accept the named module without functional specs yet. Those it requires must have them. */
  options: ParseOptions = {},
): ChainEntry[] {
  const dirs = resolveTemplateDirs(plainFile, templateDirs);
  const root = resolve(buildRoot ?? modulesRoot(projectDirOf(plainFile)));
  // A project that builds into one folder builds every module of a chain there (place.ts) - unless the caller names
  // where to build.
  const into = buildRoot === undefined ? buildIntoOf(projectDirOf(plainFile))?.code : undefined;
  // Once for a parse scope - a copy of the list, for a caller that builds on it: the chains of a project's modules hold
  // each other's, and looking across the project asks for each of them again and again.
  const key = `chain\0${resolve(plainFile)}\0${dirs.join("\0")}\0${root}\0${into ?? ""}\0${JSON.stringify(options)}`;
  return [...keptForParse(key, () => requiresChainOf(plainFile, dirs, root, options, into))];
}

function requiresChainOf(plainFile: string, dirs: string[], root: string, options: ParseOptions, into?: string): ChainEntry[] {
  const chain: ChainEntry[] = [];
  const seen = new Set<string>();

  const visit = (file: string, requiredBy: string[]): string => {
    const [moduleName, tree, requires] = plainFileParser(basename(file), dirs, requiredBy.length === 0 ? options : {});

    if (requiredBy.includes(moduleName)) {
      throw new Error(`Circular requires: ${[...requiredBy, moduleName].join(" -> ")}`);
    }
    if (seen.has(moduleName)) return moduleName;

    let previous: string | null = null;
    for (const required of requires) {
      previous = visit(locateModule(required, dirs), [...requiredBy, moduleName]);
    }

    seen.add(moduleName);
    chain.push({
      moduleName,
      plainFile: resolve(file),
      buildDir: into ?? buildDirUnder(root, moduleName),
      requires: previous,
      funcIds: [...getFrids(tree)],
    });
    return moduleName;
  };

  visit(resolve(plainFile), []);
  return chain;
}

/** The .plain files in a folder itself, not in the folders in it, sorted. */
function plainFilesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION))
      .map((entry) => join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

/** Whether a .plain file is a test plain file by what it says of itself: a `func_id:` binding it to a functional spec. */
function bindsAFunctionalSpec(plainFile: string): boolean {
  try {
    return loadFrontmatter(readFileSync(plainFile, "utf8").split("\r\n").join("\n")).metadata[FUNC_ID_KEY] !== undefined;
  } catch {
    return false;
  }
}

/** The .plain files that make a project, as turri reads them - see `projectSources`. */
export interface ProjectSources {
  /** Its modules, sorted. */
  modules: string[];
  /** Its import modules, sorted. */
  imports: string[];
}

/**
 * A project's modules and import modules, as every whole-project read of turri's takes them - standing, the build order,
 * the sentinel's checks, a front end's list. Its modules: the .plain files in its folder, the one `module:` in
 * config.turri.yaml names - wherever it is - and every module their requires chains reach, found beside each or in a
 * `template/` folder there. Its import modules: those among its .plain files, those in its `template/` folder, and every
 * file of the project a module imports. A test plain file is neither, nor is a .plain file in a folder of the project
 * that none of these names: turri does not build it.
 */
export function projectSources(projectDir: string): ProjectSources {
  const root = resolve(projectDir);
  let named: string | undefined;
  try {
    const module = readProjectConfig(root).module;
    named = module !== undefined ? resolve(root, module) : undefined;
  } catch {
    /* a config that does not parse names no module */
  }
  if (named !== undefined && (!named.endsWith(PLAIN_SOURCE_FILE_EXTENSION) || !existsSync(named))) named = undefined;
  // Every module and import module is in one of these: the project's folder, the named module's, and their template/.
  const dirs = [...new Set([root, ...(named !== undefined ? [dirname(named)] : [])].flatMap((dir) => [dir, join(dir, "template")]))];
  const files = dirs.flatMap(plainFilesIn);
  // Asked for on every check of a test plain file's place: worked out again only once one of these files changes.
  const stamp = `${named ?? ""}\n${stampOf(files)}`;
  const kept = keptSources.get(root);
  if (kept !== undefined && kept.stamp === stamp) return { modules: [...kept.sources.modules], imports: [...kept.sources.imports] };
  const sources = sourcesOf(root, named, files);
  if (!files.some((file) => racy(file))) {
    keptSources.set(root, { stamp, sources });
    if (keptSources.size > 16) keptSources.delete(keptSources.keys().next().value!);
  }
  return { modules: [...sources.modules], imports: [...sources.imports] };
}

const keptSources = new Map<string, { stamp: string; sources: ProjectSources }>();

/** When each file was last written, a line each - what a cached answer is kept against. */
function stampOf(files: string[]): string {
  return files
    .map((file) => {
      try {
        const { mtimeMs, size } = statSync(file);
        return `${file}:${mtimeMs}:${size}`;
      } catch {
        return `${file}:gone`;
      }
    })
    .join("\n");
}

/** Written less than a second ago: rewritten within the same tick of the file system's clock, to the same size, it would look the same. */
function racy(file: string): boolean {
  try {
    return statSync(file).mtimeMs > Date.now() - 1000;
  } catch {
    return true;
  }
}

/** `projectSources` worked out: each file's frontmatter read once. */
function sourcesOf(root: string, named: string | undefined, files: string[]): ProjectSources {
  const read = new Map<string, { imports: string[]; requires: string[] }>();
  const frontOf = (file: string) => {
    let front = read.get(file);
    if (front === undefined) {
      const list = (metadata: Record<string, unknown>, key: string) => ((metadata[key] as unknown[] | undefined) ?? []).filter((name): name is string => typeof name === "string");
      try {
        const metadata = readPlainSourceMetadata(readFileSync(file, "utf8")).metadata;
        front = { imports: list(metadata, IMPORT_DIRECTIVE), requires: list(metadata, REQUIRES_DIRECTIVE) };
      } catch {
        front = { imports: [], requires: [] };
      }
      read.set(file, front);
    }
    return front;
  };
  // What the files there import, by path - an import module is one of these, or is kept in a template/ folder.
  const imported = new Set<string>();
  for (const file of files) {
    for (const name of frontOf(file).imports) {
      if (isStdlibModule(name)) continue;
      const bare = name.replace(/^\.\//, "");
      for (const dir of resolveTemplateDirs(file)) {
        const candidate = join(dir, `${bare}${PLAIN_SOURCE_FILE_EXTENSION}`);
        if (existsSync(candidate)) imported.add(resolve(candidate));
      }
    }
  }
  const isImport = (file: string) => basename(dirname(file)) === "template" || imported.has(file);
  const modules = new Set<string>();
  const imports = new Set<string>(files.filter((file) => basename(dirname(file)) === "template" && isWithin(file, root)));
  // The project's own files a .plain file imports, through the import modules between - never the standard library's.
  const importsFrom = (file: string) => {
    for (const name of frontOf(file).imports) {
      if (isStdlibModule(name)) continue;
      const bare = name.replace(/^\.\//, "");
      const at = [dirname(file), ...resolveTemplateDirs(file)].map((dir) => resolve(dir, `${bare}${PLAIN_SOURCE_FILE_EXTENSION}`)).find((candidate) => existsSync(candidate));
      if (at === undefined || imports.has(at) || !isWithin(at, root)) continue;
      imports.add(at);
      importsFrom(at);
    }
  };
  const reach = (module: string) => {
    if (modules.has(module) || !isWithin(module, root)) return;
    modules.add(module);
    importsFrom(module);
    for (const name of frontOf(module).requires) {
      try {
        reach(resolve(locateModule(name, resolveTemplateDirs(module))));
      } catch {
        /* not there: nothing more of the chain to find */
      }
    }
  };
  const seeds = [...plainFilesIn(root), ...(named !== undefined && !plainFilesIn(root).includes(named) ? [named] : [])];
  for (const file of seeds) {
    if (bindsAFunctionalSpec(file)) continue;
    if (isImport(file)) imports.add(file);
    else reach(file);
  }
  for (const module of modules) imports.delete(module);
  return { modules: [...modules].sort(), imports: [...imports].sort() };
}

/** The modules a .plain file's frontmatter says it requires, by name; none when it cannot be read. */
function requiresOf(plainFile: string): string[] {
  try {
    return ((readPlainSourceMetadata(readFileSync(plainFile, "utf8")).metadata[REQUIRES_DIRECTIVE] as unknown[] | undefined) ?? []).filter((name): name is string => typeof name === "string");
  } catch {
    return [];
  }
}

/** A project's modules, sorted - `projectSources`' - what standing, the build order and the sentinel read. */
export function projectPlainFiles(projectDir: string): string[] {
  return projectSources(projectDir).modules;
}

/**
 * A project's .plain files in the order they are built: each after every module it requires, as its requires chain has
 * them (`resolveRequiresChain`) - taken in the order given, by name without `files`, each brought in after what it
 * requires. A module whose chain does not resolve - it does not parse, a module it requires is not there, a cycle - goes
 * after what its front matter says it requires, as far as those are found. `files`, absolute or from the project: the
 * ones to order, every other module of a chain left out; without it, the project's modules (`projectSources`).
 */
export function requiresOrder(projectDir: string, options: { files?: string[] } = {}): string[] {
  const root = resolve(projectDir);
  const files = (options.files ?? projectPlainFiles(root)).map((file) => resolve(root, file));
  const wanted = new Set(files);
  const order: string[] = [];
  const placed = new Set<string>();
  const add = (file: string) => {
    if (placed.has(file)) return;
    placed.add(file);
    if (wanted.has(file)) order.push(file);
  };
  const visiting = new Set<string>();
  const place = (file: string) => {
    if (placed.has(file) || visiting.has(file)) return;
    visiting.add(file);
    try {
      for (const entry of resolveRequiresChain(file, [], undefined, { allowNoFunctionalities: true })) add(entry.plainFile);
    } catch {
      let requires: string[] = [];
      try {
        requires = ((readPlainSourceMetadata(readFileSync(file, "utf8")).metadata[REQUIRES_DIRECTIVE] as unknown[] | undefined) ?? []).filter((name): name is string => typeof name === "string");
      } catch {
        // Not read: nothing to put it after.
      }
      const dirs = resolveTemplateDirs(file);
      for (const name of requires) {
        try {
          place(resolve(locateModule(name, dirs)));
        } catch {
          // Not there: nothing to put it after.
        }
      }
      add(file);
    }
    visiting.delete(file);
  };
  withParseCache(() => {
    for (const file of files) place(file);
  });
  return order;
}

/** The .plain files that import `plainFile` - read from beside it, and, kept in a `template/` folder, from the folder it is in. */
function importersOf(plainFile: string): string[] {
  const file = resolve(plainFile);
  const dir = dirname(file);
  const name = basename(file, PLAIN_SOURCE_FILE_EXTENSION);
  const dirs = [dir, ...(basename(dir) === "template" ? [dirname(dir)] : [])];
  return dirs.flatMap((at) => {
    let names: string[];
    try {
      names = readdirSync(at).filter((entry) => entry.endsWith(PLAIN_SOURCE_FILE_EXTENSION));
    } catch {
      return [];
    }
    return names
      .map((entry) => join(at, entry))
      .filter((path) => {
        if (path === file || !resolveTemplateDirs(path).includes(dir)) return false;
        try {
          return ((readPlainSourceMetadata(readFileSync(path, "utf8")).metadata[IMPORT_DIRECTIVE] as string[] | undefined) ?? []).includes(name);
        } catch {
          return false;
        }
      });
  });
}

/**
 * Whether a .plain file is an import module - one a .plain file imports, or one kept in a `template/` folder - rather than
 * a module of its own. It is no codebase: its reqs and definitions are built in the modules that import it.
 */
export function isImportModule(plainFile: string): boolean {
  return basename(dirname(resolve(plainFile))) === "template" || importersOf(plainFile).length > 0;
}

/** The modules of their own that import an import module, through any import modules between. */
export function importingModules(plainFile: string): string[] {
  const found = new Set<string>();
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const importer of importersOf(file)) {
      if (isImportModule(importer)) walk(importer);
      else found.add(importer);
    }
  };
  walk(resolve(plainFile));
  return [...found];
}
