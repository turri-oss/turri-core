import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { MODULES_DIR, readConfigFile } from "../project/index.ts";

/**
 * A project's tooling - its testing scripts, and where its config says they are.
 */

/** A testing script by its name - `run_unittests_python.sh`, `prepare_environment_node.sh` - and a config file of turri's. */
const SCRIPT_FILE = /^(run_|prepare_environment).*\.(sh|ps1|bat|cmd)$/;
export const CONFIG_FILE_NAME = /^config\.turri(\..+)?\.yaml$/;

/** The keys of config.turri.yaml the tooling's fixers may change: where the testing scripts are, and the toolchains' folders. */
export const TOOLING_CONFIG_KEYS = ["unittests-script", "conformance-tests-script", "prepare-environment-script", "toolchains"];

/**
 * The project's tooling: its testing scripts - `test_scripts/`, a `run_*.sh` or `prepare_environment*.sh` at its root,
 * and each script its config names - and its `config.turri*.yaml` files. In the project, and in a project one folder
 * down (***plain kept in plain/). Never a .plain file: the ***plain is the person's.
 */
export function projectTooling(cwd: string): string[] {
  const root = resolve(cwd);
  const projects = [root, ...listDirs(root).filter((dir) => listFiles(dir).some((name) => CONFIG_FILE_NAME.test(name)))];
  return [
    ...new Set(
      projects.flatMap((project) => {
        const configs = listFiles(project).filter((name) => CONFIG_FILE_NAME.test(name));
        const named = configs.flatMap((name) => {
          const config = readConfigFile(join(project, name));
          return [config.unittestsScript, config.conformanceTestsScript, config.prepareEnvironmentScript]
            .filter((path): path is string => typeof path === "string")
            .map((path) => resolve(project, path));
        });
        return [
          join(project, "test_scripts"),
          ...listFiles(project)
            .filter((name) => SCRIPT_FILE.test(name))
            .map((name) => join(project, name)),
          ...configs.map((name) => join(project, name)),
          ...named,
        ];
      }),
    ),
  ].filter((path) => !path.endsWith(".plain"));
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== MODULES_DIR && entry.name !== "node_modules")
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** The top-level keys whose values differ between two config texts - one that does not parse differing in every key. */
export function changedKeys(before: string, after: string): string[] {
  const parse = (text: string): Record<string, unknown> | undefined => {
    try {
      const value = loadYaml(text);
      return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : value === undefined || value === null
          ? {}
          : undefined;
    } catch {
      return undefined;
    }
  };
  const [was, now] = [parse(before), parse(after)];
  if (was === undefined || now === undefined) return ["the file as a whole - it no longer reads as YAML"];
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]));
}
