// Exercise the same two shell entry points turri calls, with deliberately misleading candidate tooling.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

const project = dirname(import.meta.dirname);
const root = realpathSync(mkdtempSync(join(tmpdir(), "turri candidate-")));
const dir = join(root, "build");
const slashed = (path) => path.split(sep).join("/");
function check(script, expected, pattern, ...args) {
  const entry = `run_${script}_typescript.sh`;
  const result = spawnSync("bash", [entry, ...[dir, ...args].map(slashed)], {
    cwd: join(root, "test_scripts"),
    encoding: "utf8",
    env: { ...process.env, EXPECTED_BUILD: dir, EXPECTED_SUITE: args[0] },
  });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, expected, output);
  assert.match(output, pattern);
  console.log(`${script}: ${pattern} (exit ${expected})`);
}

try {
  cpSync(join(project, "test_scripts"), join(root, "test_scripts"), { recursive: true });
  cpSync(join(project, "base"), join(root, "base"), { recursive: true, filter: (file) => !file.endsWith("node_modules") });
  mkdirSync(dir);
  for (const folder of ["src", "tests", "scripts"]) mkdirSync(join(dir, folder));
  for (const file of ["package-lock.json", "eslint.config.mjs", "tsconfig.json", ".prettierrc.json", "scripts/complexity.ts", "complexity-baseline.json"]) {
    copyFileSync(join(project, "base", file), join(dir, file));
  }
  const manifest = JSON.parse(readFileSync(join(project, "base", "package.json"), "utf8"));
  manifest.scripts = { test: "exit 0", "complexity:check": "exit 0" };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "vitest.config.ts"), 'export default { test: { exclude: ["**/*"], passWithNoTests: true } };\n');
  mkdirSync(join(dir, "tests", "support"));
  writeFileSync(join(dir, "tests", "support", "setup.ts"), 'throw new Error("working copy setup ran");\n');
  const source = join(dir, "src", "example.ts");
  const test = join(dir, "tests", "example.test.ts");
  const example = (n) =>
    `import { expect, it } from "vitest";\nimport { answer } from "../src/example.ts";\n\nit("checks the answer", () => {\n  expect(process.cwd()).toBe(process.env.EXPECTED_BUILD);\n  expect(answer()).toBe(${n});\n});\n`;
  writeFileSync(source, "export const answer = () => 42;\n");
  writeFileSync(test, example(42));
  check("unittests", 0, /1 passed/);
  const stamp = join(dir, "node_modules", ".turri-install");
  const installed = statSync(stamp).mtimeMs;
  assert.equal(realpathSync(join(dir, "node_modules")), join(dir, "node_modules"));
  // A partial library can be checked before its index exists. Only emitted JSDoc counts.
  const interfaces = join(root, "resources", "interface");
  mkdirSync(interfaces, { recursive: true });
  mkdirSync(join(dir, "src", "system"));
  const sdk = join(dir, "src", "system", "checks.ts");
  writeFileSync(
    join(interfaces, "system.d.ts"),
    [
      "// src/system/checks.ts",
      "// SDK: Check, verdict",
      "export interface Check {",
      "    /** Suggested fix. */",
      "    fix?: string;",
      "}",
      "/** A verdict.\n * @returns True when ready.\n */",
      "export declare function verdict(): boolean;",
      "// src/system/later.ts",
      "// SDK: Later",
      "export type Later = string;",
      "",
    ].join("\r\n"),
  );
  const documented = [
    "export interface Check {",
    "  /** Suggested fix. */",
    "  fix?: string;",
    "}",
    "",
    "/** A verdict. @returns True when ready. */",
    "export function verdict(): boolean {",
    "  return true;",
    "}",
    "",
  ].join("\n");
  writeFileSync(sdk, documented);
  check("unittests", 0, /checked 3 declarations and members \(partial system\)/);
  writeFileSync(
    sdk,
    "/** File summary. */\n" + documented.replace("/** Suggested fix. */", "// Suggested fix.").replace("True when ready", "False when ready"),
  );
  check("unittests", 80, /Check: unexpected emitted JSDoc[\s\S]*Check\.fix: missing emitted JSDoc[\s\S]*verdict: changed emitted JSDoc/);
  rmSync(join(dir, "src", "system"), { recursive: true });
  const unformatted = "export const answer=()=>42\n";
  writeFileSync(source, unformatted);
  check("unittests", 80, /Prettier: src\/example.ts\s+@@[^\n]*\n-export const answer=\(\)=>42\r?\n\+export const answer = \(\) => 42;/);
  assert.equal(readFileSync(source, "utf8"), unformatted);
  writeFileSync(source, "export const answer = () => 42;\n");
  writeFileSync(test, example(7));
  check("unittests", 1, /checks the answer/);
  writeFileSync(test, example(42));
  writeFileSync(source, "export const answer = (a = 42, b = 0, c = 0, d = 0, e = 0, f = 0) => a + b + c + d + e + f;\n");
  check("unittests", 80, /params 6 exceeds 5/);
  writeFileSync(join(dir, "scripts", "complexity.ts"), "process.exit(0);\n");
  writeFileSync(join(dir, "complexity-baseline.json"), '{"src/example.ts::answer":{"params":100}}');
  check("unittests", 80, /Verification input missing or changed: scripts\/complexity.ts/);
  const suite = join(root, "conformance");
  mkdirSync(suite);
  writeFileSync(
    join(suite, "location.test.ts"),
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      "",
      'test("uses the supplied build and suite", () => {',
      "  assert.equal(process.cwd(), process.env.EXPECTED_BUILD);",
      "  assert.equal(import.meta.dirname, process.env.EXPECTED_SUITE);",
      "});",
      "",
    ].join("\n"),
  );
  check("conformance_tests", 0, /uses the supplied build and suite/, suite);
  assert.equal(statSync(stamp).mtimeMs, installed);
  const scenario = join(suite, "simple case.test.ts");
  const exampleTest = 'import test from "node:test";\n\ntest("example",()=>{})\n';
  writeFileSync(scenario, exampleTest);
  check("conformance_tests", 80, /Prettier: simple case.test.ts[\s\S]*\+test\("example", \(\) => \{\}\);/, suite);
  assert.equal(readFileSync(scenario, "utf8"), exampleTest);
  rmSync(scenario);
  writeFileSync(join(suite, "empty.test.ts"), "export {};\n");
  check("conformance_tests", 1, /No passing, non-skipped tests/, suite);
} finally {
  rmSync(root, { recursive: true, force: true });
}
