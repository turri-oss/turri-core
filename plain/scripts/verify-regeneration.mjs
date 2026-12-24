#!/usr/bin/env node
// Run from any directory. Only the regeneration step writes to the real ***plain project.
import { execFileSync, spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { candidateHead, exportCandidate, git, latestReport, selection } from "./selection.mjs";
import { copyModule } from "./copy-module.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    existing: { type: "boolean" },
    libraries: { type: "boolean" },
    full: { type: "boolean" },
    "from-scratch": { type: "boolean" },
    "sanity-only": { type: "boolean" },
    help: { type: "boolean" },
  },
});
if (values.libraries && (values.help || !positionals.length || values["from-scratch"] || values["sanity-only"])) {
  console.log("Usage: npm run verify:regen -- <library>... [--full] (base first, tip last)");
  process.exit(values.help ? 0 : 1);
}
const selected = values.libraries ? selection(positionals) : undefined;
const top = selected?.top ?? positionals[0]?.replace(/\.plain$/, "");
if (values.help || (!selected && positionals.length !== 1) || !/^[\w-][\w.-]*$/.test(top ?? "") || (values.existing && values["from-scratch"])) {
  console.log("Usage: ./plain/scripts/verify-regeneration.mjs <top-module> [--existing | --from-scratch] [--sanity-only]");
  process.exit(values.help ? 0 : 1);
}

const project = dirname(import.meta.dirname);
const repo = dirname(project);
const reports = join(repo, ".scratch", "verification");
mkdirSync(reports, { recursive: true });
const evidence = mkdtempSync(join(reports, `${top}-`));
const temp = mkdtempSync(join(tmpdir(), "turri-verify-"));
const core = join(temp, "turri-core");
const cli = join(temp, "turri-cli");
const suite = join(temp, "turri-e2e");
const code = join(temp, "candidate");
const env = { ...process.env, npm_config_prefer_offline: "true" };
delete env.TURRI_BIN;
delete env.NODE_OPTIONS;
delete env.TURRI_IN_PLACE;
const summary = { top, node: process.version, options: values, started: new Date(), status: "running", stages: [] };
const save = () => writeFileSync(join(evidence, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

function run(stage, cwd, command, ...args) {
  const file = join(evidence, `${stage}.log`);
  console.log(`→ ${stage}: ${file}`);
  const step = { stage, started: new Date() };
  summary.stages.push(step);
  save();
  const fd = openSync(file, "w");
  try {
    const result = spawnSync(command, args, { cwd, env, stdio: ["ignore", fd, fd], windowsHide: true });
    step.exit = result.status;
    step.finished = new Date();
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${stage} failed (${result.signal ?? result.status}). See ${file}`);
  } finally {
    closeSync(fd);
  }
}

// Only fixed npm arguments, never user input. npm.cmd requires a command interpreter on Windows.
function npm(stage, cwd, ...args) {
  if (process.platform === "win32") run(stage, cwd, "cmd.exe", "/d", "/c", "npm.cmd", ...args);
  else run(stage, cwd, "npm", ...args);
}

// Include new acceptance tests that haven't been committed yet. Never relink a developer's checkout.
function snapshot(name, dest) {
  const source = resolve(repo, "..", name);
  const files = git(source, "ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0");
  for (const file of files) {
    if (file && existsSync(join(source, file))) cpSync(join(source, file), join(dest, file));
  }
  return { commit: git(source, "rev-parse", "HEAD").trim(), changes: git(source, "status", "--porcelain") };
}

function checkLink(from) {
  const require = createRequire(join(from, "package.json"));
  const resolved = realpathSync(dirname(require.resolve("@turri-dev/core/package.json")));
  if (resolved !== realpathSync(core)) throw new Error(`${from} resolves the wrong core: ${resolved}`);
}

function candidate() {
  if (!selected && !values.existing) {
    const report = join(evidence, "regeneration.json");
    run(
      "regenerate",
      project,
      process.execPath,
      "--conditions=turri-source",
      join(cli, "bin", "turri.mjs"),
      "regenerate",
      `${top}.plain`,
      ...(values["from-scratch"] ? ["--from-scratch"] : []),
      "--report",
      report,
      "--build-dir",
      code,
    );
    const { outcome, build_dir_export: exported } = JSON.parse(readFileSync(report, "utf8"));
    if (outcome.status !== "completed" || !exported?.exported || exported.module !== top) {
      throw new Error(`Expected a completed export of ${top}. Check that you named the tip of the chain.`);
    }
    return exported.commit;
  }
  const commit = candidateHead(project, top);
  exportCandidate(project, top, commit, code, selected?.libraries);
  return commit;
}

function installLibraries() {
  const libraries = [];
  for (const kind of ["src", "tests"]) {
    if (!lstatSync(join(code, kind)).isDirectory()) throw new Error(`Expected a candidate ${kind} directory`);
  }
  for (const entry of readdirSync(join(code, "src"), { withFileTypes: true })) {
    const name = entry.name;
    if (!entry.isDirectory()) throw new Error(`Unexpected source entry: ${name}`);
    const files = readdirSync(join(code, "src", name), { recursive: true });
    // The captured base includes src/plain/plain.tmLanguage.json even before the parser is built.
    if (!files.some((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))) continue;
    if (!existsSync(join(core, "src", name))) throw new Error(`Unknown core library: ${name}`);
    if (name !== "api" && !files.includes("index.ts")) throw new Error(`Missing library entry for ${name}`);
    libraries.push(name);
  }
  if (!libraries.length) throw new Error("No regenerated libraries in the candidate.");
  for (const name of readdirSync(join(code, "tests"))) {
    if (!libraries.includes(name) && existsSync(join(core, "src", name))) throw new Error(`Candidate tests but no implementation for ${name}`);
  }
  console.log(`Libraries from ${top}: ${libraries.join(", ")}`);
  for (const library of libraries) copyModule(code, core, library);
  return libraries;
}

console.log(`Verification evidence: ${evidence}`);
try {
  if (selected) latestReport(reports, selected.key, basename(evidence));
  summary.reference = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "clone", "--quiet", "--no-hardlinks", "--no-checkout", repo, core);
  git(core, "checkout", "--quiet", "--detach", summary.reference);
  summary.cli = snapshot("turri-cli", cli);
  summary.e2e = snapshot("turri-e2e", suite);
  npm("core-install", core, "ci", "--no-audit", "--no-fund");
  npm("cli-link", cli, "run", "link:core", "--", "../turri-core");
  checkLink(cli);
  const { readProjectConfig } = await import(pathToFileURL(join(core, "src", "api", "project.ts")));
  if (readProjectConfig(project).buildInto) throw new Error("Remove build-into: first. Verification requires plain_modules/.");
  summary.candidate = candidate();
  summary.libraries = installLibraries();
  if (selected) {
    if (summary.libraries.length !== selected.libraries.length || selected.libraries.some((lib) => !summary.libraries.includes(lib)))
      throw new Error("Incomplete library selection");
    summary.libraries = selected.libraries;
    summary.groups = values.full ? ["all"] : selected.groups;
    // The checker refuses regressions before writing a tighter baseline. Never change the live checkout.
    npm("complexity", core, "run", "complexity:update");
    summary.baseline = readFileSync(join(core, "complexity-baseline.json"), "utf8");
  }
  npm("sanity", core, "run", "check:full");
  if (values["sanity-only"]) {
    summary.status = "sanity-only";
  } else {
    npm("suite-link", suite, "run", "link", "--", "../turri-cli", "../turri-core");
    checkLink(cli);
    checkLink(suite);
    env.TURRI_BIN = join(cli, "bin", "turri.mjs");
    env.E2E_RESULTS_DIR = join(evidence, "results");
    env.E2E_WORK_DIR = mkdtempSync(join(tmpdir(), "turri-e2e-projects-"));
    env.E2E_STRICT = "1";
    delete env.E2E_SKIP_DOCTOR;
    npm("e2e", suite, "run", "e2e", ...(selected && !values.full ? ["--", ...selected.groups] : []));
    const results = readdirSync(env.E2E_RESULTS_DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(env.E2E_RESULTS_DIR, f), "utf8")));
    if (!results.length || results.some((test) => test.state !== "pass")) throw new Error("Missing or unsuccessful E2E results");
    if (selected) {
      for (const group of selected.groups)
        if (!results.some((test) => test.file === `tests/e2e/${group}.test.ts`)) throw new Error(`No acceptance results for ${group}`);
      if (candidateHead(project, top) !== summary.candidate || git(repo, "rev-parse", "HEAD").trim() !== summary.reference)
        throw new Error("Reference or candidate changed while verifying. Run verification again.");
    }
    summary.scenarios = results.length;
    summary.status = "passed";
  }
  console.log(`Finished: ${summary.status} - ${summary.scenarios ?? 0} scenarios, ${summary.reference.slice(0, 8)} + ${summary.candidate.slice(0, 8)}`);
} catch (error) {
  summary.status = "failed";
  summary.error = error.message;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  summary.finished = new Date();
  save();
  rmSync(temp, { recursive: true, force: true });
}
