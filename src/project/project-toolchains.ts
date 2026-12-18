import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { resolveTemplateDirs, NON_FUNCTIONAL_REQUIREMENTS, plainFileParser, sectionMarkdown, withParseCache } from "../plain/index.ts";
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

type ModuleReqs = { module: string; reqs: string[] };

function plainFileNames(project: string): string[] | undefined {
  try {
    return readdirSync(project).filter((name) => name.endsWith(".plain"));
  } catch {
    return undefined;
  }
}

function addModuleReqs(modules: ModuleReqs[], path: string): void {
  try {
    const [module, tree] = plainFileParser(basename(path), resolveTemplateDirs(path), { allowNoFunctionalities: true });
    modules.push({ module, reqs: sectionMarkdown(tree, NON_FUNCTIONAL_REQUIREMENTS) });
  } catch {
    // A file that does not parse, or an import module read on its own, names nothing here.
  }
}

/** The implementation reqs of every module in a project's folder, as the parser has them - imports in. */
export function projectImplementationReqs(project: string): ModuleReqs[] {
  const files = plainFileNames(project);
  if (!files) return [];
  return withParseCache(() => {
    const modules: ModuleReqs[] = [];
    for (const name of files) addModuleReqs(modules, join(project, name));
    return modules;
  });
}

/**
 * `projectImplementationReqs`, giving the host's thread back between modules: a host - doctor on its own thread - answers
 * meanwhile. Each module is parsed as `plainFileParser` keeps it, so the chain below one parsed already is not again.
 */
export async function projectImplementationReqsAsync(project: string): Promise<ModuleReqs[]> {
  const files = plainFileNames(project);
  if (!files) return [];
  const modules: ModuleReqs[] = [];
  for (const name of files) {
    await yieldToHost();
    addModuleReqs(modules, join(project, name));
  }
  return modules;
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
  let found: boolean | undefined;
  const modules = projectImplementationReqs(project);
  const versions = new Map<string, string | undefined>();
  const here = toolchainCheck(has, () => (found ??= jdk()));
  for (const need of modules.flatMap(({ reqs }) => stackOf(reqs.join("\n")))) {
    if (need.version !== undefined && !versions.has(need.toolchain) && need.commands.some(here)) versions.set(need.toolchain, version(need.toolchain));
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
  const needs = modules.flatMap(({ reqs }) => stackOf(reqs.join("\n")));
  let found = false;
  if (needs.some((need) => need.commands.includes("java")) && has("java")) found = await jdk();
  const here = toolchainCheck(has, () => found);
  const versions = new Map<string, string | undefined>();
  for (const need of needs) {
    if (need.version !== undefined && !versions.has(need.toolchain) && need.commands.some(here)) versions.set(need.toolchain, await version(need.toolchain));
  }
  return needsAgainst(modules, here, versions);
}
