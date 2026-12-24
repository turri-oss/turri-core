// A selection is an ordered list of libraries from one committed, cumulative build. Its tip is last.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const groups = new Map(["system", "plain", "prompts", "project", "context", "ledger"].map((name) => [name, name === "plain" ? "parser" : name]));
export const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });

export function selection(names) {
  const libraries = names.map((name) => name.replace(/\.plain$/, ""));
  if (!libraries.length || new Set(libraries).size !== libraries.length || libraries.some((name) => !groups.has(name))) {
    throw new Error(`Choose one or more distinct libraries, base first: ${[...groups.keys()].join(", ")}.`);
  }
  return { libraries, top: libraries.at(-1), groups: libraries.map((name) => groups.get(name)), key: libraries.join("-") };
}

export function candidateHead(project, top) {
  const history = join(project, "plain_modules", top, ".plaingit");
  if (!existsSync(history)) throw new Error(`No local history for ${top}. Regenerate it first.`);
  if (existsSync(join(history, "turri-work-under-way"))) throw new Error(`${top} has work under way. Finish the pulse first.`);
  const commit = git(project, "--git-dir", history, "rev-parse", "--verify", "HEAD^{commit}").trim();
  git(project, "--git-dir", history, "cat-file", "-e", `${commit}:code/.turri.json`);
  return commit;
}

export function exportCandidate(project, top, commit, dest, libraries) {
  const history = join(project, "plain_modules", top, ".plaingit");
  const paths = libraries?.flatMap((name) => [`src/${name}`, `tests/${name}`]) ?? ["src", "tests"];
  const tree = git(project, "--git-dir", history, "ls-tree", "-r", `${commit}:code`, "--", ...paths);
  if (/^(120000|160000) /m.test(tree)) throw new Error("Unexpected link or submodule in candidate.");
  mkdirSync(dest);
  const archive = join(dest, "candidate.tar");
  git(project, "--git-dir", history, "archive", "--output", archive, `${commit}:code`, "--", ...paths);
  execFileSync("tar", ["-xf", "candidate.tar"], { cwd: dest });
}

export function latestReport(reports, key, evidence) {
  const file = join(reports, `${key}.latest`);
  if (evidence) writeFileSync(file, evidence);
  if (!existsSync(file)) throw new Error("Run verify:regen with these libraries first.");
  const id = readFileSync(file, "utf8");
  if (!/^[\w-]+$/.test(id)) throw new Error("Invalid verification directory.");
  return join(reports, id, "summary.json");
}
