#!/usr/bin/env node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyLibraries } from "./copy-module.mjs";
import { candidateHead, exportCandidate, git, latestReport, selection } from "./selection.mjs";

function checkBaseline(repo, text) {
  const previous = JSON.parse(git(repo, "show", "HEAD:complexity-baseline.json"));
  for (const [key, metrics] of Object.entries(JSON.parse(text))) {
    for (const [metric, limit] of Object.entries(metrics)) {
      if (!Number.isInteger(limit) || !(limit <= previous[key]?.[metric])) throw new Error(`Unverified complexity allowance: ${key} ${metric}`);
    }
  }
}

export function adopt(repo, names) {
  const { top, libraries, key } = selection(names);
  const project = join(repo, "plain");
  const report = latestReport(join(repo, ".scratch", "verification"), key);
  const summary = JSON.parse(readFileSync(report, "utf8"));
  if (summary.status !== "passed" || summary.top !== top || JSON.stringify(summary.libraries) !== JSON.stringify(libraries) || !summary.scenarios) {
    throw new Error(`No passing verification for this selection. See ${report}`);
  }
  const commit = candidateHead(project, top);
  if (summary.reference !== git(repo, "rev-parse", "HEAD").trim() || summary.candidate !== commit) {
    throw new Error("The reference or candidate has changed. Run verify:regen again.");
  }
  const paths = libraries.flatMap((name) => [`src/${name}`, `tests/${name}`]);
  const dirty = git(repo, "status", "--porcelain", "--untracked-files=all", "--ignored", "--", ...paths, "complexity-baseline.json");
  if (dirty) throw new Error(`Refusing to overwrite local changes. Commit or stash the affected paths first:\n${dirty.trimEnd()}`);
  checkBaseline(repo, summary.baseline);
  const temp = mkdtempSync(join(tmpdir(), "turri-adopt-"));
  try {
    const code = join(temp, "candidate");
    exportCandidate(project, top, commit, code, libraries);
    const baseline = join(temp, "complexity-baseline.json");
    writeFileSync(baseline, summary.baseline);
    copyLibraries(code, repo, libraries, baseline);
    console.log(`Adopted ${libraries.join(", ")} from ${top} at ${commit}. Review with git status.`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    adopt(dirname(dirname(import.meta.dirname)), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
