import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyCodebase, inventory, inventoryText, listFiles } from "../../src/capture/inventory.ts";

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-inventory-")));
  const put = (path: string, text: string) => {
    mkdirSync(join(root, ...path.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(root, ...path.split("/")), text);
  };
  put("src/app/main.py", "a\nb\nc\n");
  put("src/app/util.py", "x\n");
  put("tests/test_main.py", "t\nt\n");
  put("package-lock.json", "{\n}\n");
  put("logo.png", "\u0000PNG");
  put("node_modules/dep/index.js", "skipped\n");
  put("plain/config.turri.yaml", "module: x\n");
  put("plain/x.plain", "***plain\n");
  put("old/config.turri.yaml", "module: y\n");
  put("old/y.plain", "***plain\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a codebase's inventory", () => {
  it("lists every file but dependencies, the capture's own folder and turri projects inside it, with their lines", () => {
    const inv = inventory(root, [join(root, "plain")]);
    expect(inv.files.map((file) => file.path)).toEqual(["logo.png", "package-lock.json", "src/app/main.py", "src/app/util.py", "tests/test_main.py"]);
    expect(inv.files.find((file) => file.path === "logo.png")).toEqual({ path: "logo.png", lines: 0, binary: true });
    // A lock file is copied with the code, never counted as its lines.
    expect(inv.files.find((file) => file.path === "package-lock.json")!.lines).toBe(0);
    expect(inv.lines).toBe(6);
    expect(inv.folders).toEqual([
      { path: "src", files: 2, lines: 4 },
      { path: "src/app", files: 2, lines: 4 },
      { path: "tests", files: 1, lines: 2 },
    ]);
  });

  it("is what git sees in a repo: what it ignores is left out", () => {
    writeFileSync(join(root, ".gitignore"), "build/\n");
    mkdirSync(join(root, "build"));
    writeFileSync(join(root, "build", "out.js"), "built\n");
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    const files = listFiles(root, [join(root, "plain")]);
    expect(files).toContain(".gitignore");
    expect(files).not.toContain("build/out.js");
    expect(files).toContain("src/app/main.py");
  });

  it("shows the folders as deep as fits, and every file when kept on disk", () => {
    const inv = inventory(root, [join(root, "plain")]);
    const shown = inventoryText(inv);
    expect(shown).toContain(`${root}: 5 files, 6 lines of text (and 1 binary files).`);
    expect(shown).toContain("| src/app/ | 2 | 4 |");
    expect(shown).toContain("At the root: logo.png (binary), package-lock.json (0 lines).");
    expect(inventoryText(inv, true)).toContain("| tests/test_main.py | 2 |");
  });

  it("copies the codebase for a sub-agent to run - lock files with it, no turri project", () => {
    const target = join(root, "..", `${root.split(/[\\/]/).at(-1)}-copy`);
    try {
      copyCodebase(root, target);
      expect(readdirSync(target).sort()).toEqual(["logo.png", "package-lock.json", "plain", "src", "tests"].filter((name) => name !== "plain"));
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });
});
