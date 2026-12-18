import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readProjectConfig } from "./config.ts";
import { renderPrompt } from "../prompts/index.ts";
import { isProjectDir, projectRootOf } from "./paths.ts";

/**
 * A project's or codebase's own AGENTS.md files, given explicitly to the agents turri runs on it: a capture's sub-agents,
 * cultivate's skills (the testing-script skills among them) and a pulse's coding, conformance, review, debugger and
 * script-repair agents. Never walked all the way up to the home folder or the disk's root - only the project itself,
 * the codebase it builds into or is captured from, its base folder, and the folders a sub-agent is given.
 */

export interface AgentsFile {
  path: string;
  content: string;
}

const AGENTS_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD"] as const;

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** The AGENTS.md file in `dir` itself (`AGENTS.override.md` replacing `AGENTS.md` there), or undefined when there is none. */
export function agentsFileIn(dir: string): AgentsFile | undefined {
  const root = resolve(dir);
  for (const name of AGENTS_NAMES) {
    const candidate = join(root, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      const content = readFileSync(candidate, "utf8")
        .replace(/^\uFEFF/, "")
        .trim();
      if (content !== "") return { path: candidate, content };
    } catch {
      /* not there, or unreadable */
    }
  }
  return undefined;
}

function collectUnique(candidates: Array<AgentsFile | undefined>): AgentsFile[] {
  const seenPaths = new Set<string>();
  const seenContents = new Set<string>();
  const kept: AgentsFile[] = [];
  for (const file of candidates) {
    if (file === undefined) continue;
    const key = canonicalPath(file.path);
    if (seenPaths.has(key) || seenContents.has(file.content)) continue;
    seenPaths.add(key);
    seenContents.add(file.content);
    kept.push(file);
  }
  return kept;
}

/**
 * The AGENTS.md files of the turri project containing `cwd`: the project's own, the codebase it builds into
 * (`build-into:`) or was captured from (`capture-from:`), and its base folder (`base-folder:`), deduplicated so a copy
 * in `base/` is not read twice beside the codebase's own. Empty when `cwd` is in no turri project.
 */
export function projectAgentsFiles(cwd: string): AgentsFile[] {
  const project = projectRootOf(cwd);
  if (!isProjectDir(project)) return [];
  const dirs = [project];
  try {
    const config = readProjectConfig(project);
    for (const linked of [config.buildInto, config.captureFrom, config.baseFolder]) {
      if (linked !== undefined && linked.trim() !== "") dirs.push(resolve(project, linked));
    }
  } catch {
    /* a broken config still gives the project's own AGENTS.md */
  }
  return collectUnique(dirs.map((dir) => agentsFileIn(dir)));
}

/** The git worktree root containing `dir` (stopping before the home folder and the disk's root), or undefined. */
function gitRootOf(dir: string): string | undefined {
  const home = resolve(homedir());
  for (let at = resolve(dir); at !== home; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return undefined;
  }
  return undefined;
}

/**
 * The AGENTS.md files for a `subagent` run: those of the chat's project, of the project `writes` is in (a capture into
 * `--into`), and of each folder the sub-agent reads (the folder itself, its turri project if any, or its git root).
 */
export function subagentAgentsFiles(cwd: string, folders: string[], writes?: string): AgentsFile[] {
  const found: Array<AgentsFile | undefined> = [...projectAgentsFiles(cwd), agentsFileIn(cwd)];
  if (writes !== undefined) found.push(...projectAgentsFiles(writes));
  for (const folder of folders) {
    found.push(agentsFileIn(folder), ...projectAgentsFiles(folder));
    const repo = gitRootOf(folder);
    if (repo !== undefined) found.push(agentsFileIn(repo));
  }
  return collectUnique(found);
}

/** The AGENTS.md files rendered for an agent's system prompt, or `""` when there are none. */
export function projectAgentsBlock(files: readonly AgentsFile[], options: { code?: boolean } = {}): string {
  if (files.length === 0) return "";
  const body = files.map((file) => `<agents-md path="${file.path}">\n${file.content}\n</agents-md>`).join("\n\n");
  return renderPrompt("agents-guidance", { code: options.code === true, files: body });
}
