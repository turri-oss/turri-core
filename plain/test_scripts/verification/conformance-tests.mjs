import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { prepareBuild } from "./dependencies.mjs";
import { checkFormatting, runTool } from "./static-checks.mjs";

const suite = realpathSync(process.argv[3]);
const build = prepareBuild(process.argv[2]);
const tools = join(build, "node_modules");
const files = readdirSync(suite, { recursive: true })
  .filter((file) => file.endsWith(".ts") && statSync(join(suite, file)).isFile())
  .sort();
const tests = files.filter((file) => file.endsWith(".test.ts")).map((file) => join(suite, file));
if (!tests.length) {
  console.error(`No conformance test files in ${suite}.`);
  process.exit(1);
}

let failed = !(await checkFormatting(build, suite, files));
const scratch = mkdtempSync(join(tmpdir(), "turri-conformance-"));
try {
  symlinkSync(tools, join(scratch, "node_modules"), "junction");
  const eslint = join(scratch, "eslint.config.mjs");
  writeFileSync(
    eslint,
    `import tseslint from 'typescript-eslint';
export default tseslint.config({ files: ['**/*.ts'], extends: [...tseslint.configs.recommended] });`,
  );
  const tsconfig = join(scratch, "tsconfig.json");
  writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        noEmit: true,
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        rootDirs: [dirname(suite), build],
        allowImportingTsExtensions: true,
        skipLibCheck: true,
        types: ["node"],
      },
      include: [suite],
    }),
  );
  if (runTool(build, suite, "eslint/bin/eslint.js", "--no-config-lookup", "--config", eslint, "--max-warnings", "0", "**/*.ts")) failed = true;
  if (runTool(build, suite, "typescript/bin/tsc", "-p", tsconfig)) failed = true;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

// Node counts an empty file as a pass. Require a real, non-skipped test in every file.
const pending = new Set(tests);
const stream = run({ files: tests });
stream.on("test:fail", () => {
  process.exitCode = 1;
});
stream.on("test:summary", (summary) => {
  if (!summary.success) process.exitCode = 1;
  if (summary.file && summary.counts.passed > 0) pending.delete(realpathSync(summary.file));
});
stream.compose(spec).pipe(process.stdout, { end: false });
stream.on("end", () => {
  if (pending.size) {
    console.error(`No passing, non-skipped tests in: ${[...pending].join(", ")}`);
    process.exitCode = 1;
  }
  console.log(`Static checks: ${failed ? "failed" : "passed"}; conformance tests: exit ${process.exitCode || 0}`);
  if (!process.exitCode && failed) process.exitCode = 80;
});
