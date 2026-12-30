// Module base chain resolution, project source discovery, build ordering and importer tracing.
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  BASE_DIRECTIVE,
  FUNC_ID_KEY,
  getFrids,
  IMPORTS_DIRECTIVE,
  isStdlibModule,
  keptForParse,
  PLAIN_SOURCE_FILE_EXTENSION,
  plainFileParser,
  readPlainSourceMetadata,
  resolveTemplateDirs,
  withParseCache,
  type ParseOptions,
} from "../plain/index.ts";
import { RACY_MS } from "./config-files.ts";
import { readProjectConfig } from "./config.ts";
import { buildDirUnder, isWithin, modulesRoot, projectDirOf } from "./paths.ts";
import { buildIntoOf } from "./place.ts";

/**
 * A module's base chain and a project's build order, from its .plain files alone - kept apart from what builds the
 * chain's codebases, so what only reads ***plain (the parser's entry) loads none of the harness.
 */
export interface ChainEntry {
  moduleName: string;
  plainFile: string;
  buildDir: string;
  /** The base module whose code is copied in before this one is built. */
  base: string | null;
  funcIds: string[];
}

/** The .plain files that make a project, as turri reads them - see `projectSources`. */
export interface ProjectSources {
  /** Its modules, sorted. */
  modules: string[];
  /** Its import modules, sorted. */
  imports: string[];
}

const IMPORT_FOLDER = "template";
const SOURCES_CACHE_LIMIT = 16;

interface SourcesCacheEntry {
  stamp: string;
  sources: ProjectSources;
}

const sourcesCache = new Map<string, SourcesCacheEntry>();

/** A base module's file: the first template folder that has it. */
export function locateModule(moduleName: string, templateDirs: string[]): string {
  const fileName = `${moduleName}${PLAIN_SOURCE_FILE_EXTENSION}`;
  for (const dir of templateDirs) {
    const candidate = join(dir, fileName);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Base module '${moduleName}' not found in: ${templateDirs.join(", ")}`);
}

/**
 * The chain to build, bottom first.
 *
 * Depth-first, post-order: every base module is listed before the module
 * itself. The parser has already rejected circular base modules, and a module reached twice is
 * emitted once.
 */
export function resolveBaseChain(
  plainFile: string,
  templateDirs: string[] = [],
  buildRoot?: string,
  /** Accept the named module without functional specs yet. Its base modules must have them. */
  options: ParseOptions = {},
): ChainEntry[] {
  const absFile = resolve(plainFile);
  const dirs = resolveTemplateDirs(absFile, templateDirs);
  const project = projectDirOf(absFile);
  const shared = buildRoot === undefined ? buildIntoOf(project) : undefined;
  const resolvedBuildRoot = buildRoot !== undefined ? resolve(buildRoot) : modulesRoot(project);
  const cacheKey = `chain\u0000${absFile}\u0000${dirs.join("\u0000")}\u0000${buildRoot ?? ""}\u0000${shared?.code ?? ""}\u0000${JSON.stringify(options)}`;

  const compute = (): ChainEntry[] => {
    const emitted = new Set<string>();
    const active: string[] = [];
    const entries: ChainEntry[] = [];

    const visit = (file: string, isTarget: boolean): void => {
      const [moduleName, tree, bases] = plainFileParser(basename(file), dirs, isTarget ? options : {});
      if (active.includes(moduleName)) {
        const cycle = [...active.slice(active.indexOf(moduleName)), moduleName].join(" -> ");
        throw new Error(`Circular base: ${cycle}`);
      }
      if (emitted.has(moduleName)) return;
      active.push(moduleName);
      let lastBase: string | null = null;
      for (const baseName of bases) {
        const baseFile = locateModule(baseName, dirs);
        visit(baseFile, false);
        lastBase = baseName;
      }
      active.pop();
      emitted.add(moduleName);
      entries.push({
        moduleName,
        plainFile: resolve(file),
        buildDir: shared ? shared.code : buildDirUnder(resolvedBuildRoot, moduleName),
        base: lastBase,
        funcIds: [...getFrids(tree)],
      });
    };

    visit(absFile, true);
    return entries;
  };

  return [...keptForParse(cacheKey, compute)];
}

function readMetadataSafe(file: string): Record<string, unknown> {
  try {
    const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const meta = readPlainSourceMetadata(raw).metadata;
    return meta;
  } catch {
    return {};
  }
}

function listRegularPlainFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const name of entries) {
    if (!name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) continue;
    const full = join(dir, name);
    try {
      if (statSync(full).isFile()) files.push(full);
    } catch {
      // Skip unreadable entries.
    }
  }
  return files.sort();
}

function normalizedImportFile(name: string): string {
  return `${name.replace(/^\.\//, "")}${PLAIN_SOURCE_FILE_EXTENSION}`;
}

function configuredModulePath(resolvedRoot: string): string {
  try {
    const mod = readProjectConfig(resolvedRoot).module;
    if (!mod) return "";
    const candidate = resolve(resolvedRoot, mod);
    return candidate.endsWith(PLAIN_SOURCE_FILE_EXTENSION) && existsSync(candidate) ? candidate : "";
  } catch {
    return "";
  }
}

function collectInitialScan(resolvedRoot: string): { configuredPath: string; scanned: string[]; templateFiles: Set<string>; rootFiles: Set<string> } {
  const configuredPath = configuredModulePath(resolvedRoot);
  const dirsToScan: Array<{ dir: string; isTemplate: boolean }> = [];
  const seenDirs = new Set<string>();
  const addDir = (dir: string, isTemplate: boolean): void => {
    const r = resolve(dir);
    if (seenDirs.has(r)) return;
    seenDirs.add(r);
    dirsToScan.push({ dir: r, isTemplate });
  };

  addDir(resolvedRoot, false);
  addDir(join(resolvedRoot, IMPORT_FOLDER), true);
  if (configuredPath) {
    addDir(dirname(configuredPath), false);
    addDir(join(dirname(configuredPath), IMPORT_FOLDER), true);
  }

  const scanned: string[] = [];
  const scannedSet = new Set<string>();
  const templateFiles = new Set<string>();
  const rootFiles = new Set<string>();
  for (const { dir, isTemplate } of dirsToScan) {
    for (const file of listRegularPlainFiles(dir)) {
      if (!scannedSet.has(file)) {
        scannedSet.add(file);
        scanned.push(file);
      }
      if (isTemplate && isWithin(file, resolvedRoot)) templateFiles.add(file);
      else if (dir === resolvedRoot) rootFiles.add(file);
    }
  }
  return { configuredPath, scanned, templateFiles, rootFiles };
}

function computeScanStamp(configuredPath: string, scanned: string[]): { stamp: string; cacheable: boolean } {
  const now = Date.now();
  let cacheable = true;
  const parts: string[] = [];
  for (const file of scanned) {
    try {
      const st = statSync(file);
      if (st.mtimeMs >= now - RACY_MS) cacheable = false;
      parts.push(`${file}:${st.mtimeMs}:${st.size}`);
    } catch {
      cacheable = false;
      parts.push(`${file}:gone`);
    }
  }
  return { stamp: `${configuredPath}\n${parts.join("\n")}`, cacheable };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

/**
 * A project's modules and import modules, as every whole-project read of turri's takes them - standing, the build order,
 * the sentinel's checks, a front end's list. Its modules: the .plain files in its folder, the one `module:` in
 * config.turri.yaml names - wherever it is - and every module their base chains reach, found beside each or in a
 * `template/` folder there. Its import modules: those among its .plain files, those in its `template/` folder, and every
 * file of the project a module imports. A test plain file is neither, nor is a .plain file in a folder of the project
 * that none of these names: turri does not build it.
 */
function collectMarkedImports(scanned: string[], templateFiles: Set<string>, getMeta: (f: string) => Record<string, unknown>): Set<string> {
  const marked = new Set<string>(templateFiles);
  for (const file of scanned) {
    const dirs = resolveTemplateDirs(file);
    for (const imp of stringList(getMeta(file)[IMPORTS_DIRECTIVE])) {
      if (isStdlibModule(imp)) continue;
      const targetName = normalizedImportFile(imp);
      for (const d of dirs) {
        const candidate = resolve(d, targetName);
        if (existsSync(candidate)) marked.add(candidate);
      }
    }
  }
  return marked;
}

function collectReachableModules(
  resolvedRoot: string,
  rootFiles: Set<string>,
  configuredPath: string,
  markedImports: Set<string>,
  getMeta: (f: string) => Record<string, unknown>,
): Set<string> {
  const modules = new Set<string>();
  const queue: string[] = [];
  const enqueue = (file: string): void => {
    if (modules.has(file) || !isWithin(file, resolvedRoot)) return;
    modules.add(file);
    queue.push(file);
  };
  for (const file of rootFiles) {
    if (!markedImports.has(file) && getMeta(file)[FUNC_ID_KEY] === undefined) enqueue(file);
  }
  if (configuredPath && !markedImports.has(configuredPath) && getMeta(configuredPath)[FUNC_ID_KEY] === undefined) {
    enqueue(configuredPath);
  }
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i]!;
    const dirs = resolveTemplateDirs(file);
    for (const base of stringList(getMeta(file)[BASE_DIRECTIVE])) {
      try {
        enqueue(resolve(locateModule(base, dirs)));
      } catch {
        // Ignore missing base during discovery.
      }
    }
  }
  return modules;
}

function collectReachableImports(
  resolvedRoot: string,
  modules: Set<string>,
  templateFiles: Set<string>,
  getMeta: (f: string) => Record<string, unknown>,
): Set<string> {
  const imports = new Set<string>(templateFiles);
  const queue: string[] = [...modules, ...templateFiles];
  const visited = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i]!;
    if (visited.has(file)) continue;
    visited.add(file);
    const searchOrder = [dirname(file), ...resolveTemplateDirs(file)];
    for (const imp of stringList(getMeta(file)[IMPORTS_DIRECTIVE])) {
      if (isStdlibModule(imp)) continue;
      const targetName = normalizedImportFile(imp);
      const hit = searchOrder.map((d) => resolve(d, targetName)).find((c) => existsSync(c));
      if (hit && isWithin(hit, resolvedRoot) && !imports.has(hit)) {
        imports.add(hit);
        queue.push(hit);
      }
    }
  }
  for (const mod of modules) imports.delete(mod);
  return imports;
}

/**
 * A project's modules and import modules, as every whole-project read of turri's takes them - standing, the build order,
 * the sentinel's checks, a front end's list. Its modules: the .plain files in its folder, the one `module:` in
 * config.turri.yaml names - wherever it is - and every module their base chains reach, found beside each or in a
 * `template/` folder there. Its import modules: those among its .plain files, those in its `template/` folder, and every
 * file of the project a module imports. A test plain file is neither, nor is a .plain file in a folder of the project
 * that none of these names: turri does not build it.
 */
export function projectSources(projectDir: string): ProjectSources {
  const resolvedRoot = resolve(projectDir);
  const { configuredPath, scanned, templateFiles, rootFiles } = collectInitialScan(resolvedRoot);
  const { stamp, cacheable } = computeScanStamp(configuredPath, scanned);
  const cached = sourcesCache.get(resolvedRoot);
  if (cached && cached.stamp === stamp) {
    return { modules: [...cached.sources.modules], imports: [...cached.sources.imports] };
  }
  const metaByFile = new Map<string, Record<string, unknown>>();
  const getMeta = (file: string): Record<string, unknown> => {
    let m = metaByFile.get(file);
    if (!m) {
      m = readMetadataSafe(file);
      metaByFile.set(file, m);
    }
    return m;
  };
  const markedImports = collectMarkedImports(scanned, templateFiles, getMeta);
  const modules = collectReachableModules(resolvedRoot, rootFiles, configuredPath, markedImports, getMeta);
  const imports = collectReachableImports(resolvedRoot, modules, templateFiles, getMeta);
  const result: ProjectSources = { modules: [...modules].sort(), imports: [...imports].sort() };
  if (cacheable) {
    if (!sourcesCache.has(resolvedRoot) && sourcesCache.size >= SOURCES_CACHE_LIMIT) {
      const oldest = sourcesCache.keys().next().value;
      if (oldest !== undefined) sourcesCache.delete(oldest);
    }
    sourcesCache.set(resolvedRoot, { stamp, sources: result });
  }
  return { modules: [...result.modules], imports: [...result.imports] };
}

/** A project's modules, sorted - `projectSources`' - what standing, the build order and the sentinel read. */
export function projectPlainFiles(projectDir: string): string[] {
  return projectSources(projectDir).modules;
}

/**
 * A project's .plain files in the order they are built: each after every base module of its chain, as its base chain has
 * them (`resolveBaseChain`) - taken in the order given, by name without `files`, each brought in after its base
 * modules. A module whose chain does not resolve - it does not parse, a base module is not there, a cycle - goes
 * after what its front matter names under `base:`, as far as those are found. `files`, absolute or from the project: the
 * ones to order, every other module of a chain left out; without it, the project's modules (`projectSources`).
 */
export function baseOrder(projectDir: string, options: { files?: string[] } = {}): string[] {
  const resolvedRoot = resolve(projectDir);
  const inputs = options.files ? options.files.map((f) => resolve(resolvedRoot, f)) : projectSources(resolvedRoot).modules;
  const requested = new Set<string>(inputs);
  const emitted = new Set<string>();
  const ordered: string[] = [];

  const emit = (file: string): void => {
    const abs = resolve(file);
    if (emitted.has(abs)) return;
    emitted.add(abs);
    if (requested.has(abs)) ordered.push(abs);
  };

  const fallbackVisit = (file: string, active: Set<string>): void => {
    const abs = resolve(file);
    if (emitted.has(abs) || active.has(abs)) return;
    active.add(abs);
    const dirs = resolveTemplateDirs(abs);
    for (const base of stringList(readMetadataSafe(abs)[BASE_DIRECTIVE])) {
      try {
        fallbackVisit(locateModule(base, dirs), active);
      } catch {
        // Ignore missing base.
      }
    }
    active.delete(abs);
    emit(abs);
  };

  withParseCache(() => {
    for (const file of inputs) {
      if (emitted.has(file)) continue;
      try {
        const chain = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
        for (const entry of chain) emit(entry.plainFile);
      } catch {
        fallbackVisit(file, new Set<string>());
      }
    }
  });
  return ordered;
}

function isDirectImporter(candFile: string, abs: string, dir: string, name: string): boolean {
  if (candFile === abs) return false;
  const imports = stringList(readMetadataSafe(candFile)[IMPORTS_DIRECTIVE]);
  if (!imports.includes(name)) return false;
  return resolveTemplateDirs(candFile).some((d) => resolve(d) === dir);
}

function directImportersOf(plainFile: string): string[] {
  const abs = resolve(plainFile);
  const dir = dirname(abs);
  const name = basename(abs, PLAIN_SOURCE_FILE_EXTENSION);
  const candidateDirs = basename(dir) === IMPORT_FOLDER ? [dir, dirname(dir)] : [dir];
  const found: string[] = [];
  for (const candDir of candidateDirs) {
    let entries: string[];
    try {
      entries = readdirSync(candDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) continue;
      const candFile = resolve(candDir, entry);
      if (isDirectImporter(candFile, abs, dir, name)) found.push(candFile);
    }
  }
  return found;
}

/**
 * Whether a .plain file is an import module - one a .plain file imports, or one kept in a `template/` folder - rather than
 * a module of its own. It is no codebase: its reqs and definitions are built in the modules that import it.
 */
export function isImportModule(plainFile: string): boolean {
  const abs = resolve(plainFile);
  if (basename(dirname(abs)) === IMPORT_FOLDER) return true;
  return directImportersOf(abs).length > 0;
}

/** The modules of their own that import an import module, through any import modules between. */
export function importingModules(plainFile: string): string[] {
  const abs = resolve(plainFile);
  const visited = new Set<string>([abs]);
  const consumers: string[] = [];

  const visit = (file: string): void => {
    for (const importer of directImportersOf(file)) {
      if (visited.has(importer)) continue;
      visited.add(importer);
      if (isImportModule(importer)) {
        visit(importer);
      } else {
        consumers.push(importer);
      }
    }
  };

  visit(abs);
  return consumers;
}
