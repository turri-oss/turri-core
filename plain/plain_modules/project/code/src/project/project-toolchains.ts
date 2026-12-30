// Inspecting project implementation requirements against host toolchains.
// func-id: inspect-project-stack
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NON_FUNCTIONAL_REQUIREMENTS, plainFileParser, resolveTemplateDirs, withParseCache, type MementoItem } from "../plain/index.ts";
import {
  jdkHere,
  jdkHereAsync,
  needsAgainst,
  onMachinePath,
  stackOf,
  toolchainCheck,
  versionHere,
  versionHereAsync,
  yieldToHost,
  type MachineNeeds,
} from "../system/index.ts";

/**
 * What a project's `.plain` modules need of this machine: their implementation requirements matched against the
 * machine's installed toolchains and versions.
 */
type ModuleReqs = {
  module: string;
  reqs: string[];
};

function plainEntriesIn(project: string): string[] {
  try {
    return readdirSync(project).filter((name) => name.endsWith(".plain"));
  } catch {
    return [];
  }
}

function parseModuleReqs(fileName: string, dirs: string[]): ModuleReqs | undefined {
  try {
    const [moduleName, tree] = plainFileParser(fileName, dirs, { allowNoFunctionalities: true });
    const raw = tree[NON_FUNCTIONAL_REQUIREMENTS];
    const reqs = Array.isArray(raw) ? (raw as MementoItem[]).map((item) => item.markdown) : [];
    return { module: moduleName, reqs };
  } catch {
    return undefined;
  }
}

/** The implementation reqs of every module in a project's folder, as the parser has them - imports in. */
export function projectImplementationReqs(project: string): ModuleReqs[] {
  const entries = plainEntriesIn(project);
  if (entries.length === 0) return [];
  const dirs = resolveTemplateDirs(join(project, "project.plain"));
  return withParseCache(() => {
    const result: ModuleReqs[] = [];
    for (const fileName of entries) {
      const parsed = parseModuleReqs(fileName, dirs);
      if (parsed) result.push(parsed);
    }
    return result;
  });
}

/**
 * `projectImplementationReqs`, giving the host's thread back between modules: a host - doctor on its own thread - answers
 * meanwhile. Each module is parsed as `plainFileParser` keeps it, so the chain below one parsed already is not again.
 */
export async function projectImplementationReqsAsync(project: string): Promise<ModuleReqs[]> {
  const entries = plainEntriesIn(project);
  if (entries.length === 0) return [];
  const dirs = resolveTemplateDirs(join(project, "project.plain"));
  const result: ModuleReqs[] = [];
  for (const fileName of entries) {
    await yieldToHost();
    const parsed = parseModuleReqs(fileName, dirs);
    if (parsed) result.push(parsed);
  }
  return result;
}

/**
 * What a project's modules need of this machine, which of it the machine lacks - `has` finding a command, and on macOS
 * a JDK behind `java` (`toolchainCheck`), asked at most once - and which it has older than their reqs pin: `version`
 * says the machine's, asked at most once a toolchain.
 */
export function stackOnMachine(
  project: string,
  has: (command: string) => boolean = onMachinePath,
  jdk: () => boolean = jdkHere,
  version: (toolchain: string) => string | undefined = versionHere,
): MachineNeeds {
  const modules = projectImplementationReqs(project);
  let jdkCached: boolean | undefined;
  const checkJdk = (): boolean => {
    if (jdkCached === undefined) jdkCached = jdk();
    return jdkCached;
  };
  const here = toolchainCheck(has, checkJdk);
  const versions = new Map<string, string | undefined>();
  for (const mod of modules) {
    for (const need of stackOf(mod.reqs.join("\n"))) {
      if (!need.version || versions.has(need.toolchain)) continue;
      if (need.commands.some((cmd) => here(cmd))) {
        versions.set(need.toolchain, version(need.toolchain));
      }
    }
  }
  return needsAgainst(modules, here, versions);
}

/** `stackOnMachine`, never holding the host's thread up: the modules parsed one a turn, a JDK and versions asked without blocking. */
export async function stackOnMachineAsync(
  project: string,
  has: (command: string) => boolean = onMachinePath,
  jdk: () => boolean | Promise<boolean> = jdkHereAsync,
  version: (toolchain: string) => string | undefined | Promise<string | undefined> = versionHereAsync,
): Promise<MachineNeeds> {
  const modules = await projectImplementationReqsAsync(project);
  const allNeeds = modules.flatMap((mod) => stackOf(mod.reqs.join("\n")));
  const needsJava = allNeeds.some((need) => need.commands.includes("java"));
  const javaOk = needsJava && has("java") ? await jdk() : true;
  const here = toolchainCheck(has, () => javaOk);
  const versions = new Map<string, string | undefined>();
  for (const need of allNeeds) {
    if (!need.version || versions.has(need.toolchain)) continue;
    if (need.commands.some((cmd) => here(cmd))) {
      versions.set(need.toolchain, await version(need.toolchain));
    }
  }
  return needsAgainst(modules, here, versions);
}
