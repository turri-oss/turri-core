import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { compareBundle } from "../test_scripts/verification/interfaces.mjs";
import { adopt } from "./adopt-regeneration.mjs";
import { candidateHead, git, latestReport } from "./selection.mjs";
import { copyLibraries } from "./copy-module.mjs";

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "turri verify "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function put(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

test("the compiler checks the exact consumer surface, not only mutual assignability", (t) => {
  const root = temp(t);
  const files = {
    "types.ts": `export interface Item {value: string; label?: string}
export type Id<T> = {id: T};
export const tag = 'tag';
export function read(x:Item, count?:number) {return x.value;}`,
    "index.ts": `export {read, type Item, tag, type Id} from './types.ts';`,
    "other.ts": `export { read } from './types.ts';`,
  };
  const reference = `declare module "src/sample/types.ts" {
    export interface Item {value:string; label?:string}
    export type Id<T> = {id:T};
    export const tag: 'tag';
    export function read(x:Item, count?:number):string;
  }
  declare module "src/sample/index.ts" {
    export {read, type Item, tag, type Id} from "src/sample/types.ts";
  }`;
  function check(changes = {}) {
    const paths = Object.entries({ ...files, ...changes }).map(([file, text]) => {
      const path = join(root, "src", "sample", file);
      put(path, text);
      return path;
    });
    const options = { strict: true, skipLibCheck: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext, allowImportingTsExtensions: true };
    return compareBundle(ts, ts.createProgram(paths, options), root, reference).join("\n");
  }
  assert.equal(check(), "");
  for (const [from, to, expected] of [
    ["label?: string", "label: string", /Item: signature/],
    ["value: string", "value: string; extra?: string", /Item: signature/],
    ["value: string", "value: any", /Item: signature/],
    ["id: T", "id: number", /Id: signature/],
    ["count?:number", "count:number", /read: signature/],
    ["count?:number", "...count:number[]", /read: signature/],
    ["return x.value", "return 1", /read: signature/],
    ["const tag = 'tag'", "type tag = 'tag'", /tag: signature/],
    ["export const tag", "export const extra=1; export const tag", /unexpected export extra/],
  ])
    assert.match(check({ "types.ts": files["types.ts"].replace(from, to) }), expected, to);
  assert.match(check({ "index.ts": files["index.ts"].replace("tag,", "") }), /missing export tag/);
  assert.match(check({ "index.ts": files["index.ts"].replace("tag,", "type tag,") }), /expected re-export tag/);
  assert.match(check({ "index.ts": files["index.ts"].replace("read,", "") + "export {read} from './other.ts';" }), /expected re-export read/);
});

function commit(repo) {
  git(repo, "add", ".");
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"], {
    cwd: repo,
  });
  return git(repo, "rev-parse", "HEAD").trim();
}

test("adoption rejects stale or failed verification and dirty files, and copies the exact verified commit", (t) => {
  const repo = temp(t);
  git(repo, "init", "-q");
  const candidate = join(repo, "plain", "plain_modules", "system");
  const folders = ["src/system", "tests/system"];
  for (const folder of folders) put(join(repo, folder, "previous.ts"), "old");
  put(join(repo, "complexity-baseline.json"), "{}");
  const reference = commit(repo);
  git(repo, "init", "-q", "--separate-git-dir", join(candidate, ".plaingit"), candidate);
  for (const folder of folders) put(join(candidate, "code", folder, "index.ts"), "verified");
  put(join(candidate, "code", ".turri.json"), "{}");
  const head = commit(candidate);
  assert.equal(candidateHead(join(repo, "plain"), "system"), head);
  const reports = join(repo, ".scratch", "verification");
  mkdirSync(reports, { recursive: true });
  const report = latestReport(reports, "system", "example");
  const summary = { status: "passed", libraries: ["system"], top: "system", scenarios: 1, reference, candidate: head, baseline: "{}" };
  const run = () => adopt(repo, ["system"]);
  put(report, JSON.stringify({ ...summary, status: "failed" }));
  assert.throws(run, /No passing/);
  put(report, JSON.stringify({ ...summary, candidate: "stale" }));
  assert.throws(run, /changed/);
  put(report, JSON.stringify({ ...summary, reference: "stale" }));
  assert.throws(run, /changed/);
  put(report, JSON.stringify({ ...summary, baseline: '{"x":{"lines":100}}' }));
  assert.throws(run, /allowance/);
  put(report, JSON.stringify(summary));
  const dirty = join(repo, "tests", "system", "mine.ts");
  put(dirty, "my work");
  assert.throws(run, /overwrite/);
  assert.equal(readFileSync(dirty, "utf8"), "my work");
  rmSync(dirty);
  const extra = join(candidate, "code", "src", "system", "index.ts");
  put(extra, "uncommitted");
  run();
  for (const folder of folders) {
    assert.equal(readFileSync(join(repo, folder, "index.ts"), "utf8"), "verified");
    assert.equal(existsSync(join(repo, folder, "previous.ts")), false);
  }
});

test("one missing candidate directory leaves every destination untouched", (t) => {
  const root = temp(t),
    code = join(root, "candidate");
  for (const folder of ["src/system", "tests/system", "src/plain", "tests/plain"]) {
    put(join(root, folder, "index.ts"), "original");
    if (folder !== "tests/plain") put(join(code, folder, "index.ts"), "candidate");
  }
  assert.throws(() => copyLibraries(code, root, ["system", "plain"]), /Expected a directory/);
  assert.equal(readFileSync(join(root, "src/system/index.ts"), "utf8"), "original");
});
