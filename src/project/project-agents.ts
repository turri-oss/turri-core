// Collecting and rendering AGENTS.md guidance files for projects and subagents.
// func-id: [collect-agent-guidance, render-agent-guidance]
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { formatPrompt } from "../prompts/index.ts";
import { readProjectConfig } from "./config.ts";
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

const CANDIDATE_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD"] as const;
const LEADING_BOM = /^\uFEFF/;

/** The AGENTS.md file in `dir` itself (`AGENTS.override.md` replacing `AGENTS.md` there), or undefined when there is none. */
export function agentsFileIn(dir: string): AgentsFile | undefined {
  const resolved = resolve(dir);
  for (const name of CANDIDATE_NAMES) {
    const candidate = join(resolved, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      const content = readFileSync(candidate, "utf8").replace(LEADING_BOM, "").trim();
      if (content.length > 0) return { path: candidate, content };
    } catch {
      // Skip unreadable candidates.
    }
  }
  return undefined;
}

function canonicalKey(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function deduplicateFiles(files: AgentsFile[]): AgentsFile[] {
  const seenPaths = new Set<string>();
  const seenContents = new Set<string>();
  const result: AgentsFile[] = [];
  for (const file of files) {
    const pathKey = canonicalKey(file.path);
    if (seenPaths.has(pathKey) || seenContents.has(file.content)) continue;
    seenPaths.add(pathKey);
    seenContents.add(file.content);
    result.push(file);
  }
  return result;
}

function nearestGitRoot(dir: string): string | undefined {
  const home = resolve(homedir());
  let current = resolve(dir);
  for (;;) {
    if (current === home) return undefined;
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * The AGENTS.md files of the turri project containing `cwd`: the project's own, the codebase it builds into
 * (`build-into:`) or was captured from (`capture-from:`), and its base folder (`base-folder:`), deduplicated so a copy
 * in `base/` is not read twice beside the codebase's own. Empty when `cwd` is in no turri project.
 */
export function projectAgentsFiles(cwd: string): AgentsFile[] {
  const project = projectRootOf(cwd);
  const dirs = [project];
  if (isProjectDir(project)) {
    try {
      const cfg = readProjectConfig(project);
      if (cfg.buildInto) dirs.push(resolve(project, cfg.buildInto));
      if (cfg.captureFrom) dirs.push(resolve(project, cfg.captureFrom));
      if (cfg.baseFolder) dirs.push(resolve(project, cfg.baseFolder));
    } catch {
      // Keep only the project directory on settings failure.
    }
  }
  const found: AgentsFile[] = [];
  for (const dir of dirs) {
    const file = agentsFileIn(dir);
    if (file) found.push(file);
  }
  return deduplicateFiles(found);
}

/**
 * The AGENTS.md files for a `subagent` run: those of the chat's project, of the project `writes` is in (a capture into
 * `--into`), and of each folder the sub-agent reads (the folder itself, its turri project if any, or its git root).
 */
export function subagentAgentsFiles(cwd: string, folders: string[], writes?: string): AgentsFile[] {
  const collected: AgentsFile[] = [...projectAgentsFiles(cwd)];
  const cwdFile = agentsFileIn(cwd);
  if (cwdFile) collected.push(cwdFile);
  if (writes) collected.push(...projectAgentsFiles(writes));
  for (const folder of folders) {
    const own = agentsFileIn(folder);
    if (own) collected.push(own);
    collected.push(...projectAgentsFiles(folder));
    const gitRoot = nearestGitRoot(folder);
    if (gitRoot) {
      const gitFile = agentsFileIn(gitRoot);
      if (gitFile) collected.push(gitFile);
    }
  }
  return deduplicateFiles(collected);
}

/** The AGENTS.md files rendered for an agent's system prompt, or `""` when there are none. */
export function projectAgentsBlock(files: readonly AgentsFile[], options: { code?: boolean } = {}): string {
  if (files.length === 0) return "";
  const rendered = files.map((file) => `<agents-md path="${file.path}">\n${file.content}\n</agents-md>`).join("\n\n");
  return formatPrompt("agents-guidance", { code: options.code === true, files: rendered });
}
