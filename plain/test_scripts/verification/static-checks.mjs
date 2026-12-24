import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { base } from "./dependencies.mjs";

export function runTool(build, cwd, entry, ...args) {
  console.log(`+ ${entry} ${args.join(" ")}`);
  const result = spawnSync(process.execPath, [join(build, "node_modules", entry), ...args], { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const text = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");

// Compare the seeded inputs directly. Run only the reviewed checker and configuration, never a substitute.
export function checkInputs(build, full) {
  const files = [".prettierrc.json", "tsconfig.json", "eslint.config.mjs", "scripts/complexity.ts", "complexity-baseline.json"];
  if (full) files.push("tests/support/setup.ts");
  let ok = true;
  for (const file of files) {
    const original = text(join(base, file));
    try {
      if (text(join(build, file)) === original) continue;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    console.error(`Verification input missing or changed: ${file}. Restore it from the reviewed base.`);
    ok = false;
  }
  return ok;
}

export async function checkFormatting(build, cwd, files, options = {}) {
  const { format } = await import(pathToFileURL(join(build, "node_modules", "prettier", "index.mjs")));
  const config = cwd === build ? "--config .prettierrc.json" : "--no-config";
  let ok = true;
  for (const name of files) {
    const file = name.split(sep).join("/");
    try {
      const original = readFileSync(join(cwd, name), "utf8");
      const formatted = await format(original, { ...options, filepath: file });
      if (formatted === original) continue;
      ok = false;
      const patch = spawnSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", file, "-"], {
        cwd,
        input: formatted,
        encoding: "utf8",
      });
      console.log(`Prettier: ${file}\n${patch.stdout?.replace(/^[\s\S]*?(?=@@)/, "") || "Formatting differs."}`);
      console.log(`In your shell: prettier --write ${config} './${file.replaceAll("'", "'\\''")}'`);
    } catch (error) {
      console.error(error);
      ok = false;
    }
  }
  return ok;
}

export async function checkSources(build, scratch, full) {
  const files = (dir) =>
    readdirSync(dir, { recursive: true })
      .filter((name) => name.endsWith(".ts"))
      .map((name) => join(dir, name));
  const sources = files("src");
  const setup = join("tests", "support", "setup.ts");
  const tests = files("tests").filter((file) => full || file !== setup);
  const checker = join(scratch, "complexity.ts");
  copyFileSync(join(base, "scripts", "complexity.ts"), checker);
  const { measure, compare } = await import(pathToFileURL(checker));
  const rows = sources.flatMap((file) => measure(file.split(sep).join("/"), readFileSync(file, "utf8")));
  const { regressions } = compare(rows, JSON.parse(text(join(base, "complexity-baseline.json"))));
  console.log(`Complexity: ${rows.length} functions, ${regressions.length} regressions`);
  if (!rows.length) console.error("No production functions measured");
  for (const issue of regressions) console.error(issue);
  const formatted = await checkFormatting(build, build, [...sources, ...tests], JSON.parse(text(join(base, ".prettierrc.json"))));

  // The base's relative include paths and ESLint project must point at the supplied build.
  const config = JSON.parse(text(join(base, "tsconfig.json")));
  const project = join(scratch, "tsconfig.json");
  const testProject = join(scratch, "tsconfig.tests.json");
  const src = join(build, "src");
  writeFileSync(project, JSON.stringify({ ...config, include: [src] }));
  writeFileSync(testProject, JSON.stringify({ extends: project, include: [src, join(build, "tests")], exclude: full ? [] : [join(build, setup)] }));
  const production = runTool(build, build, "typescript/bin/tsc", "-p", project);
  const unit = runTool(build, build, "typescript/bin/tsc", "-p", testProject);
  const eslint = join(scratch, "eslint.config.mjs");
  copyFileSync(join(base, "eslint.config.mjs"), eslint);
  const lint = runTool(
    build,
    build,
    "eslint/bin/eslint.js",
    "--no-config-lookup",
    "--config",
    eslint,
    "--max-warnings",
    "0",
    ...(full ? [] : ["--ignore-pattern", "tests/support/setup.ts"]),
    "src/**/*.ts",
    "tests/**/*.ts",
  );
  return rows.length > 0 && !regressions.length && formatted && !production && !unit && !lint;
}
