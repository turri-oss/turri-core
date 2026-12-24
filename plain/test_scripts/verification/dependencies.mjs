import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const project = resolve(import.meta.dirname, "../..");
export const base = join(project, "base");

// This is only an install cache key. Verification policy comes from the project's reviewed files.
export function prepareBuild(folder) {
  const build = realpathSync(folder);
  process.chdir(build);
  console.log(`Build: ${build}`);
  const hash = createHash("sha256").update(`${process.platform}-${process.arch}-${process.version}`);
  for (const file of ["package.json", "package-lock.json"]) hash.update(readFileSync(file));
  const key = hash.digest("hex");
  const stamp = join("node_modules", ".turri-install");
  const required = ["vitest", "prettier", "typescript", "eslint", "typescript-eslint", "eslint-plugin-sonarjs"];
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === key && required.every((pkg) => existsSync(join("node_modules", pkg, "package.json"))))
    return build;
  const args = existsSync("node_modules") ? ["install", "--no-save"] : ["ci"];
  args.push("--include=dev", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");
  // The entry point runs under Bash, including Git Bash on Windows.
  const result = spawnSync("bash", ["-c", 'exec npm "$@"', "npm", ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  writeFileSync(stamp, key + "\n");
  return build;
}
