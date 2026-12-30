// Project file inventory and modification stamping.
// func-id: inventory-project-files
import { statSync } from "node:fs";
import { configFilesOf } from "./config-files.ts";
import { projectSources } from "./requires-chain.ts";
import { projectTestFiles } from "./test-plain-files.ts";

/** A test plain file of a project. */
export interface ProjectTestPlainFile {
  path: string;
  /** The module whose folder in the test folder it is in, when the project has that module. */
  module?: string;
  /** Why it is out of place, and where it goes - `turri parse` says the same. */
  problem?: string;
}

/**
 * The files that make a project, as turri reads them - so a front end lists what turri works on, and knows when to read
 * the settings again, carrying none of turri's rules of where these files are.
 */
export interface ProjectFiles {
  /**
   * Its modules: the .plain files in its folder, the one `module:` in config.turri.yaml names, and every module their
   * requires chains reach - what standing, the build order and the sentinel read. Absolute paths, sorted.
   */
  modules: string[];
  /** Its import modules: those among its .plain files, in its `template/` folder, and every file of it a module imports. */
  imports: string[];
  /** Its test plain files, each with the module whose folder it is in and, when it is out of place, what to do. */
  testPlainFiles: ProjectTestPlainFile[];
  /** The config files turri reads now: config.turri.yaml and each module's - or the old config.yaml and its kin. */
  config: string[];
}

/** The files that make a project, as turri reads them - see `ProjectFiles`. */
export function projectFiles(projectDir: string): ProjectFiles {
  const { modules, imports } = projectSources(projectDir);
  const config = configFilesOf(projectDir);
  const testPlainFiles: ProjectTestPlainFile[] = projectTestFiles(projectDir).map((item) => {
    const entry: ProjectTestPlainFile = { path: item.path };
    if (item.module !== undefined) entry.module = item.module;
    if (item.problem !== undefined) entry.problem = item.problem;
    return entry;
  });
  return { modules, imports, testPlainFiles, config };
}

/** When each of these files was last written, in a line to compare: two that differ say one of them changed. */
export function filesStamp(paths: string[]): string {
  return paths
    .map((path) => {
      try {
        const st = statSync(path);
        return `${path}:${st.mtimeMs}:${st.size}`;
      } catch {
        return `${path}:gone`;
      }
    })
    .join("\n");
}

/** What a project's files are now, in a line to compare: which they are, and when each was last written. */
export function projectFilesStamp(files: ProjectFiles): string {
  const all = [...files.config, ...files.modules, ...files.imports, ...files.testPlainFiles.map((f) => f.path)];
  return filesStamp(all);
}
