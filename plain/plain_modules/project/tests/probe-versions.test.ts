// conformance tests of system:probe-versions
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { resolveBuildRoot, systemEntryPath } from "./support/system.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// conformance scenario banner-and-number of system:probe-versions
await test("banner-and-number: returns numeric Node version sync and async while banner includes leading v", () => {
  const entryUrl = pathToFileURL(systemEntryPath(resolveBuildRoot())).href;
  const nodeDir = path.dirname(process.execPath);
  const currentPath = process.env.PATH ?? "";
  const env = {
    ...process.env,
    PATH: currentPath.length > 0 ? `${nodeDir}${path.delimiter}${currentPath}` : nodeDir,
  };

  const script = [
    `const mod = await import(${JSON.stringify(entryUrl)});`,
    `const syncVersion = mod.versionHere("Node");`,
    `const asyncVersion = await mod.versionHereAsync("Node");`,
    `const banner = mod.probeCommandVersion("node");`,
    `process.stdout.write(JSON.stringify({ syncVersion, asyncVersion, banner }));`,
  ].join(" ");

  const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env,
    encoding: "utf8",
  });
  const parsed: unknown = JSON.parse(stdout);
  assert.ok(isRecord(parsed), "expected JSON payload object from probe");

  assert.strictEqual(parsed["syncVersion"], process.versions.node);
  assert.strictEqual(parsed["asyncVersion"], process.versions.node);
  assert.strictEqual(parsed["banner"], `v${process.versions.node}`);
});
