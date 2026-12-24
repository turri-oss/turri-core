import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { prepareBuild } from "./dependencies.mjs";
import { checkInputs, checkSources, runTool } from "./static-checks.mjs";
import { checkInterfaces } from "./interfaces.mjs";

// A partial build is useful while a module is being written. These libraries must already be complete at verification.
const requireSuite = new Set(["prompts"]);
function detectTargetModule(buildDir) {
  const parts = buildDir.split(/[\\/]/).filter(Boolean);
  if (parts.length >= 3 && parts.at(-3) === "plain_modules" && parts.at(-1) === "code" && parts.at(-2) !== ".turri") {
    return parts.at(-2);
  }
  if (parts.length >= 5 && parts.at(-5) === "plain_modules" && parts.at(-4) === ".turri" && parts.at(-3) === "scripts") {
    const key = parts.at(-2);
    const leaf = parts.at(-1);
    if (key && leaf && leaf.endsWith(`-${key}`) && leaf.length > key.length + 1) {
      return leaf.slice(0, -(key.length + 1));
    }
  }
  return undefined;
}
function isWithinDir(parent, child) {
  const p = existsSync(parent) ? realpathSync(parent) : resolve(parent);
  const c = existsSync(child) ? realpathSync(child) : resolve(child);
  const rel = relative(p, c);
  return rel !== "" && rel.split(/[\\/]/)[0] !== ".." && !isAbsolute(rel);
}

function checkSuite(reportPath, build, library) {
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const dir = join(build, "tests", library);
  const tests = report.testResults.filter((file) => file.name && isWithinDir(dir, file.name)).flatMap((file) => file.assertionResults ?? []);
  const ran = tests.filter((test) => test.status === "passed" || test.status === "failed");
  console.log(`${library} unit tests: ${tests.length} collected, ${ran.length} executed`);
  if (!ran.length) console.error(`No unit tests executed under tests/${library}/.`);
  return ran.length > 0;
}

function runTests(build, scratch, full, library) {
  const setup = join(scratch, "setup.mjs");
  if (!full) copyFileSync(join(import.meta.dirname, "setup.mjs"), setup);
  const reportPath = requireSuite.has(library) ? join(scratch, "vitest-report.json") : undefined;
  const test = {
    root: build,
    include: ["tests/**/*.test.ts"],
    testTimeout: 60000,
    allowOnly: false,
    setupFiles: [full ? join(build, "tests", "support", "setup.ts") : setup],
    ...(reportPath ? { reporters: ["default", ["json", { outputFile: reportPath }]] } : {}),
  };
  const vitest = join(scratch, "vitest.config.mjs");
  writeFileSync(vitest, `export default ${JSON.stringify({ test })};`);
  const status = runTool(build, build, "vitest/vitest.mjs", "run", "--config", vitest);
  if (status === 0 && reportPath && !checkSuite(reportPath, build, library)) return 1;
  return status;
}

async function staticChecks(build, scratch, full, library) {
  let passed = true;
  if (requireSuite.has(library) && !existsSync(join(build, "src", library, "index.ts"))) {
    console.error(`Missing required entry point: src/${library}/index.ts`);
    passed = false;
  }
  if (!(await checkSources(build, scratch, full))) passed = false;
  const ts = createRequire(join(build, "package.json"))("typescript");
  const errors = checkInterfaces(ts, build, library);
  for (const error of errors) console.error(error);
  console.log(`Interface contract: ${errors.length ? `${errors.length} error(s)` : "passed"}`);
  return passed && !errors.length;
}

const build = prepareBuild(process.argv[2]);
const library = detectTargetModule(build);
const full = existsSync(join(build, "src", "sandbox", "shell.ts"));
const scratch = mkdtempSync(join(tmpdir(), "turri-unit-"));
try {
  symlinkSync(join(build, "node_modules"), join(scratch, "node_modules"), "junction");
  writeFileSync(join(scratch, "package.json"), '{"type":"module"}');
  const trusted = checkInputs(build, full);
  let passed = false;
  try {
    passed = (await staticChecks(build, scratch, full, library)) && trusted;
  } catch (error) {
    console.error(error);
  }
  const status = runTests(build, scratch, full && trusted, library);
  console.log(`Static checks: ${passed ? "passed" : "failed"}; unit tests: exit ${status}`);
  process.exitCode = status || (passed ? 0 : 80);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
