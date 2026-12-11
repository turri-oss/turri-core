import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectFiles } from "../src/project/project-files.ts";
import { requiresOrder } from "../src/project/requires-chain.ts";
import { projectStanding } from "../src/pulses/standing.ts";

/**
 * The files that make a project, as turri reads them (project-files.ts): what a front end lists, the same as what
 * turri's own whole-project reads take - standing, the build order - so neither carries rules of its own.
 */

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-project-files-")));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string, text: string): string {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function module(path: string, front: { requires?: string[]; import?: string[] } = {}): string {
  const lines = Object.entries(front).flatMap(([key, names]) => [`${key}:`, ...names.map((name) => `  - ${name}`)]);
  const head = lines.length > 0 ? `---\n${lines.join("\n")}\n---\n\n` : "";
  return write(path, `${head}***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# one\nDo one thing.\n`);
}

describe("the files that make a project", () => {
  it("are its folder's modules, the one its config names in a folder of its own and what that requires - as standing and the build order read them", () => {
    write("template/base.plain", "***definitions***\n\n- :Thing: is a thing.\n");
    const app = module("app.plain", { import: ["base"] });
    const web = module("specs/web.plain", { requires: ["api"] });
    const api = module("specs/api.plain");
    module("notes/old.plain");
    write("tests/app/one.plain", "---\nmodule: app\nfunc_id: one\n---\n\n***conformance tests***\n\n# works\nIt works.\n");
    write("tests/stray.plain", "---\nmodule: app\nfunc_id: one\n---\n\n***conformance tests***\n\n# works\nIt works.\n");
    write("config.turri.yaml", "module: specs/web.plain\n");
    write("config.turri.app.yaml", "review: true\n");
    write("config.yaml", "another-tool: true\n");

    const files = projectFiles(dir);
    expect(files).toEqual({
      modules: [app, api, web],
      imports: [join(dir, "template", "base.plain")],
      testPlainFiles: [
        { path: join(dir, "tests", "app", "one.plain"), module: "app" },
        { path: join(dir, "tests", "stray.plain"), problem: "move it to tests/app/ (its module: app)" },
      ],
      config: [join(dir, "config.turri.app.yaml"), join(dir, "config.turri.yaml")],
    });
    // A .plain file in a folder nothing names is not the project's; turri's own reads leave the same out.
    expect(requiresOrder(dir).sort()).toEqual(files.modules);
    expect(projectStanding(dir).map((standing) => standing.plainFile)).toEqual(files.modules);
  });

  it("are the module its config names when its folder has none, and the old config.yaml while turri reads it", () => {
    const web = module("specs/web.plain");
    write("config.yaml", "module: specs/web.plain\n");
    write("config.web.yaml", "review: true\n");
    expect(projectFiles(dir)).toEqual({ modules: [web], imports: [], testPlainFiles: [], config: [join(dir, "config.web.yaml"), join(dir, "config.yaml")] });
  });

  it("are none of a config that does not parse's naming, and still list the config", () => {
    const app = module("app.plain");
    module("specs/web.plain");
    write("config.turri.yaml", "module: specs/web.plain\nmodule: again\n");
    expect(projectFiles(dir)).toMatchObject({ modules: [app], config: [join(dir, "config.turri.yaml")] });
  });
});
