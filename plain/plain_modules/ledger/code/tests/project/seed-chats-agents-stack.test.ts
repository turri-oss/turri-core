import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baseFiles, baseFilesAsync, baseFolderOf, MissingBaseFolderError, missingBaseFolder } from "../../src/project/base-folder-config.ts";
import { adoptRun, chatsFile, forgetChat, lastRun, recordedRuns, recordRun } from "../../src/project/chat-records.ts";
import { CONFIG_FILE } from "../../src/project/config-files.ts";
import { isTurriError, TurriError } from "../../src/project/errors.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../../src/project/project-agents.ts";
import { stackOnMachine, stackOnMachineAsync } from "../../src/project/project-toolchains.ts";

describe("seed folders, chat records, agent guidance, stack inspection and project errors", () => {
  let tmp: string;
  let origHome: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-misc-"));
    origHome = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(tmp, "global-home");
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("resolves seed folders, diagnoses missing seed and lists seed files", async () => {
    const proj = join(tmp, "seed-proj");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), "base-folder: seed\n");
    const api = join(proj, "api.plain");
    writeFileSync(api, "***implementation reqs***\n- Node.\n\n***functional specs***\n# a\nHi.\n");

    expect(baseFolderOf(api)).toEqual({ named: "seed", path: resolve(proj, "seed") });
    expect(missingBaseFolder(api)).toContain("is not there");
    const err = new MissingBaseFolderError("api", "seed", resolve(proj, "seed"));
    expect(err.name).toBe("MissingBaseFolderError");
    expect(err.moduleName).toBe("api");
    expect(err.message).toContain("there is no such folder");

    const seed = join(proj, "seed");
    mkdirSync(join(seed, "a"), { recursive: true });
    mkdirSync(join(seed, "node_modules"), { recursive: true });
    writeFileSync(join(seed, "z"), "z");
    writeFileSync(join(seed, "a", "b"), "b");
    writeFileSync(join(seed, ".turri-notes.md"), "notes");
    writeFileSync(join(seed, "node_modules", "x"), "x");

    expect(baseFiles(seed)).toEqual(["a/b", "z"]);
    expect(await baseFilesAsync(seed)).toEqual(["a/b", "z"]);
    expect(missingBaseFolder(api)).toBeUndefined();
  });

  it("saves, resumes, adopts and forgets chat runs", () => {
    const proj = join(tmp, "chats-proj");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), "review: true\n");

    const deadPid = 999999;
    const files: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const f = join(tmp, `s${i}.jsonl`);
      writeFileSync(f, "{}");
      files.push(f);
      recordRun(proj, {
        run: `r${i}`,
        pid: deadPid,
        started: `2026-01-0${i}T00:00:00.000Z`,
        chats: [{ id: `c${i}`, title: `Chat ${i}`, sessionFile: f }],
      });
    }
    expect(recordedRuns(proj).map((r) => r.run)).toEqual(["r6", "r5", "r4", "r3", "r2"]);
    expect(existsSync(files[0]!)).toBe(false);
    expect(existsSync(files[1]!)).toBe(true);

    const fA = join(tmp, "a.jsonl");
    const fB = join(tmp, "b.jsonl");
    const fC = join(tmp, "c.jsonl");
    writeFileSync(fA, "{}");
    writeFileSync(fC, "{}");
    const proj2 = join(tmp, "chats-proj-2");
    mkdirSync(proj2, { recursive: true });
    writeFileSync(join(proj2, CONFIG_FILE), "review: true\n");
    recordRun(proj2, {
      run: "old",
      pid: deadPid,
      started: "2026-01-01T00:00:00.000Z",
      chats: [
        { id: "a", title: "A", sessionFile: fA },
        { id: "b", title: "B", sessionFile: fB },
        { id: "c", title: "C", sessionFile: fC },
      ],
    });
    recordRun(proj2, {
      run: "new",
      pid: process.pid,
      started: "2026-01-02T00:00:00.000Z",
      chats: [{ id: "b", title: "B", sessionFile: fC }],
    });
    const resumed = lastRun(proj2);
    expect(resumed?.run).toBe("old");
    expect(resumed?.chats.map((c) => c.id)).toEqual(["a", "c"]);

    adoptRun(proj2, "old");
    expect(existsSync(fA)).toBe(true);
    forgetChat(proj2, "new", { id: "b", title: "B", sessionFile: fC });
    expect(existsSync(fC)).toBe(false);
    expect(existsSync(chatsFile(proj2))).toBe(false);
  });

  it("collects and renders agent guidance with override and deduplication", () => {
    const proj = join(tmp, "agents-proj");
    const cap = join(tmp, "cap");
    const seed = join(tmp, "seed");
    mkdirSync(proj, { recursive: true });
    mkdirSync(cap, { recursive: true });
    mkdirSync(seed, { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), `capture-from: ${cap}\nbase-folder: ${seed}\n`);
    writeFileSync(join(proj, "AGENTS.md"), "default");
    writeFileSync(join(proj, "AGENTS.override.md"), "local");
    writeFileSync(join(cap, "AGENTS.md"), "source");
    writeFileSync(join(seed, "AGENTS.md"), " source ");

    const files = projectAgentsFiles(join(proj, "plain_modules", "app", "code"));
    expect(files.map((f) => f.content)).toEqual(["local", "source"]);
    expect(projectAgentsBlock([])).toBe("");
    const rendered = projectAgentsBlock([{ path: "AGENTS.md", content: "Use tabs" }], { code: true });
    expect(rendered).toContain('<agents-md path="AGENTS.md">\nUse tabs\n</agents-md>');
  });

  it("inspects project stack synchronously and asynchronously and recognizes TurriError", async () => {
    const proj = join(tmp, "stack-proj");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "tidy.plain"), "***implementation reqs***\n- Go 1.25.\n\n***functional specs***\n# a\nHi.\n");

    const syncReport = stackOnMachine(
      proj,
      (cmd) => cmd === "go",
      () => true,
      () => "1.24.3",
    );
    const asyncReport = await stackOnMachineAsync(
      proj,
      (cmd) => cmd === "go",
      async () => true,
      async () => "1.24.3",
    );
    expect(syncReport[0]?.older[0]?.found).toBe("1.24.3");
    expect(asyncReport[0]?.older[0]?.found).toBe("1.24.3");

    const err = new TurriError("refused", "halt", { cause: "stop" });
    expect(isTurriError(err, "refused")).toBe(true);
    expect(isTurriError(err, "aborted")).toBe(false);
    expect(err.message).toBe("halt");
    expect(err.cause).toBe("stop");
  });
});
