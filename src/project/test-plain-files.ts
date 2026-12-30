// Scenario file discovery, test-path ownership, module input guards and placement checks.
// func-id: [locate-scenario-files, guard-module-inputs, inventory-project-files]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { discoverTestPlainFiles, FUNC_ID_KEY, loadFrontmatter, MODULE_KEY, PLAIN_SOURCE_FILE_EXTENSION } from "../plain/index.ts";
import { moduleConfigsOf } from "./config-files.ts";
import { DEFAULT_TEST_DIR, readProjectConfig, testDirOf } from "./config.ts";
import { isProjectDir, isWithin, projectDirOf, projectFileName, slashed } from "./paths.ts";
import { projectSources } from "./requires-chain.ts";

/** What a path under a project's test folder is: the test folder itself, or a module's folder or file in it. */
export interface TestPlace {
  projectDir: string;
  testDir: string;
  /** The module whose folder it is in - `tests/<module>/...` - when it is in one. */
  folderModule?: string;
  /** For a file: the `module:` and `func_id:` it names. */
  module?: string;
  funcId?: string;
  directory: boolean;
}

/** A module's test plain files: every .plain file under `<test-dir>/<module>/`, sorted, as absolute paths. */
export function testPlainFilesOf(plainFile: string): string[] {
  const modName = basename(plainFile, PLAIN_SOURCE_FILE_EXTENSION);
  const root = join(testDirOf(plainFile), modName);
  const found: string[] = [];

  const walk = (dir: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const full = join(dir, name);
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile() && name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
        found.push(full);
      }
    }
  };

  walk(root);
  return found;
}

/** The modules of a project, by name - its modules and its import modules (`projectSources`), a module's name winning. */
export function projectModules(projectDir: string): Map<string, string> {
  const { modules, imports } = projectSources(projectDir);
  const map = new Map<string, string>();
  for (const file of imports) {
    map.set(basename(file, PLAIN_SOURCE_FILE_EXTENSION), file);
  }
  for (const file of modules) {
    map.set(basename(file, PLAIN_SOURCE_FILE_EXTENSION), file);
  }
  return map;
}

function readBinding(path: string): { module?: string; funcId?: string } {
  try {
    const content = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    const meta = loadFrontmatter(content).metadata;
    const mod = typeof meta[MODULE_KEY] === "string" ? meta[MODULE_KEY] : undefined;
    const funcId = typeof meta[FUNC_ID_KEY] === "string" ? meta[FUNC_ID_KEY] : undefined;
    return { module: mod, funcId };
  } catch {
    return {};
  }
}

function isDirSafe(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function findProjectForTestPath(absPath: string, directory: boolean): string {
  const probe = directory ? join(absPath, "x.plain") : absPath;
  const found = projectDirOf(probe);
  if (isProjectDir(found)) return found;
  let current = directory ? absPath : dirname(absPath);
  for (;;) {
    if (basename(current) === DEFAULT_TEST_DIR) return dirname(current);
    const parent = dirname(current);
    if (parent === current) return found;
    current = parent;
  }
}

function allTestRootsOf(projectDir: string, modules: Map<string, string>): { defaultRoot: string; roots: string[] } {
  let defaultTestDir = DEFAULT_TEST_DIR;
  try {
    defaultTestDir = readProjectConfig(projectDir).testDir ?? DEFAULT_TEST_DIR;
  } catch {
    defaultTestDir = DEFAULT_TEST_DIR;
  }
  const defaultRoot = resolve(projectDir, defaultTestDir);
  const rootSet = new Set<string>([defaultRoot]);
  for (const plainFile of modules.values()) {
    rootSet.add(testDirOf(plainFile));
  }
  for (const mod of moduleConfigsOf(projectDir)) {
    try {
      const td = readProjectConfig(projectDir, mod).testDir;
      if (td) rootSet.add(resolve(projectDir, td));
    } catch {
      // Ignore unreadable module config.
    }
  }
  return { defaultRoot, roots: [...rootSet] };
}

function chooseRootForPath(
  absPath: string,
  defaultRoot: string,
  roots: string[],
  modules: Map<string, string>,
  declaredModule: string | undefined,
): string | undefined {
  if (declaredModule) {
    const modFile = modules.get(declaredModule);
    if (modFile) {
      const modRoot = testDirOf(modFile);
      if (isWithin(absPath, join(modRoot, declaredModule))) return modRoot;
    }
  }
  let best: string | undefined;
  for (const root of roots) {
    if (!isWithin(absPath, root)) continue;
    if (!best || root.length > best.length) best = root;
  }
  if (best) return best;
  return isWithin(absPath, defaultRoot) ? defaultRoot : undefined;
}

function folderOwnerOf(absPath: string, testRoot: string, directory: boolean): string | undefined {
  const rel = relative(testRoot, absPath);
  if (!rel || rel === "." || rel.startsWith("..")) return undefined;
  const parts = slashed(rel).split("/");
  if (!directory && parts.length < 2) return undefined;
  return parts[0] || undefined;
}

/**
 * Where a path is, when it is a test plain file - under the project's test folder, or a .plain file whose frontmatter
 * binds it with `module:` and `func_id:` - or the test folder, or a folder in it. Undefined for anything else.
 */
export function testPlaceOf(path: string): TestPlace | undefined {
  const absPath = resolve(path);
  const directory = isDirSafe(absPath);
  const projectDir = findProjectForTestPath(absPath, directory);
  const binding = directory ? {} : readBinding(absPath);
  const hasCompleteBinding = binding.module !== undefined && binding.funcId !== undefined;

  let defaultTestDir = DEFAULT_TEST_DIR;
  try {
    defaultTestDir = readProjectConfig(projectDir).testDir ?? DEFAULT_TEST_DIR;
  } catch {
    defaultTestDir = DEFAULT_TEST_DIR;
  }
  const defaultRoot = resolve(projectDir, defaultTestDir);
  const isNonRoot = dirname(absPath) !== projectDir;
  const checkExtraRoots = moduleConfigsOf(projectDir).length > 0 && (directory || hasCompleteBinding || isNonRoot);
  const modules = checkExtraRoots ? projectModules(projectDir) : new Map<string, string>();
  const roots = checkExtraRoots ? allTestRootsOf(projectDir, modules).roots : [defaultRoot];

  const chosenRoot = chooseRootForPath(absPath, defaultRoot, roots, modules, hasCompleteBinding ? binding.module : undefined);
  if (!chosenRoot && !hasCompleteBinding) return undefined;
  const testDir = chosenRoot ?? defaultRoot;
  const folderModule = chosenRoot ? folderOwnerOf(absPath, chosenRoot, directory) : undefined;
  const place: TestPlace = { projectDir, testDir, directory };
  if (folderModule !== undefined) place.folderModule = folderModule;
  if (binding.module !== undefined) place.module = binding.module;
  if (binding.funcId !== undefined) place.funcId = binding.funcId;
  return place;
}

/**
 * Why a tool refuses a path in place of a module: it is a test plain file - naming its module and the functional
 * spec it binds to - or a test folder. Undefined for a path that is not one.
 */
export function testPlainFileRefusal(path: string): string | undefined {
  const place = testPlaceOf(path);
  if (!place) return undefined;
  const shown = projectFileName(path, place.projectDir);
  if (place.directory) {
    const dirShown = shown.endsWith("/") ? shown : `${shown}/`;
    if (place.folderModule) {
      return `\`${dirShown}\` is the test folder of \`${place.folderModule}\`; name \`${place.folderModule}.plain\`.`;
    }
    return `\`${dirShown}\` is the test folder of the project, which holds the test plain files; name a module's .plain file.`;
  }
  const owner = place.module ?? place.folderModule;
  if (!owner) {
    return `\`${shown}\` is in the test folder, where test plain files are; name a module's .plain file.`;
  }
  const specId = place.funcId ?? basename(path, PLAIN_SOURCE_FILE_EXTENSION);
  return `\`${shown}\` is a test plain file of \`${owner}\`; name \`${owner}.plain\`, or \`${owner}:${specId}\` for that one functional spec.`;
}

/** Refuse a path that is a test plain file or a test folder, as every tool that takes a module does. */
export function refuseTestPlainFile(path: string): void {
  const refusal = testPlainFileRefusal(path);
  if (refusal) throw new Error(refusal);
}

function placementProblemOf(
  projectDir: string,
  chosenRoot: string,
  folderModule: string | undefined,
  declaredModule: string | undefined,
  modules: Map<string, string>,
): string | undefined {
  const destOf = (mod: string): string => {
    const modFile = modules.get(mod);
    const root = modFile ? testDirOf(modFile) : chosenRoot;
    return `${projectFileName(join(root, mod), projectDir)}/`;
  };
  if (!folderModule) {
    return declaredModule ? `move it to ${destOf(declaredModule)} (its module: ${declaredModule})` : "move it to the folder of its module, in the test folder";
  }
  if (!modules.has(folderModule)) {
    return declaredModule ? `no module ${folderModule}; module: ${declaredModule} is in ${destOf(declaredModule)}` : `no module ${folderModule}`;
  }
  if (declaredModule && declaredModule !== folderModule) {
    return `its module: is ${declaredModule}, not ${folderModule}; move it to ${destOf(declaredModule)}`;
  }
  const expectedRoot = testDirOf(modules.get(folderModule)!);
  if (resolve(chosenRoot) !== resolve(expectedRoot)) {
    return `move it to ${destOf(folderModule)} (the test folder configured for ${folderModule})`;
  }
  return undefined;
}

/** Every test plain file in the project's and its modules' configured roots, once, with any placement error. */
export function projectTestFiles(projectDir: string): Array<{
  path: string;
  file: string;
  testDir: string;
  module?: string;
  problem?: string;
}> {
  const resolvedProject = resolve(projectDir);
  const modules = projectModules(resolvedProject);
  const { defaultRoot, roots } = allTestRootsOf(resolvedProject, modules);
  const seen = new Set<string>();
  const discovered: string[] = [];

  for (const root of roots) {
    for (const [absPath] of discoverTestPlainFiles([root], resolvedProject)) {
      const normalized = resolve(absPath);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      discovered.push(normalized);
    }
  }
  discovered.sort();

  return discovered.map((absPath) => {
    const binding = readBinding(absPath);
    const chosenRoot = chooseRootForPath(absPath, defaultRoot, roots, modules, binding.module) ?? defaultRoot;
    const folderModule = folderOwnerOf(absPath, chosenRoot, false);
    const problem = placementProblemOf(resolvedProject, chosenRoot, folderModule, binding.module, modules);
    const entry: { path: string; file: string; testDir: string; module?: string; problem?: string } = {
      path: absPath,
      file: projectFileName(absPath, resolvedProject),
      testDir: chosenRoot,
    };
    if (folderModule && modules.has(folderModule)) entry.module = folderModule;
    if (problem !== undefined) entry.problem = problem;
    return entry;
  });
}

/** The module a test plain file belongs to, by its folder, and that module's .plain file when the project has one. */
export function moduleOfTestPlainFile(path: string): { module: string; plainFile: string | undefined } | undefined {
  const place = testPlaceOf(path);
  if (!place || !place.folderModule) return undefined;
  const modules = projectModules(place.projectDir);
  return {
    module: place.folderModule,
    plainFile: modules.get(place.folderModule),
  };
}
