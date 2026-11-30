import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterCommand, beforeCommand, type AuditScope } from "../../src/regenerate/audit.ts";
import { conversationCommand, conversationWriting, resetConversationWrites } from "../../src/regenerate/conversation-writes.ts";
import { applySpecDiff } from "../../src/regenerate/regenerate.ts";

/**
 * The audit after every agent command, on every platform: what the role may not change inside the project is put
 * back as it was - a changed file restored, a new one removed, a deleted one brought back - and the agent told. Its
 * own work is left alone.
 */

let project: string;
let app: string;
let web: string;
beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-audit-")));
  app = join(project, "plain_modules", "app");
  web = join(project, "plain_modules", "web");
  for (const dir of [join(app, "code"), join(app, "tests"), join(web, "code"), join(project, "test_scripts")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is an app.\n");
  writeFileSync(join(project, "config.yaml"), "coding-model: x\n");
  writeFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "python3 -m unittest\n");
  writeFileSync(join(project, ".env"), "D365_SECRET=s3cr3t\n");
  writeFileSync(join(app, "code", "app.py"), "print('mine')\n");
  writeFileSync(join(app, "code", ".turri.json"), '{"frids":["1"]}\n');
  writeFileSync(join(web, "code", "web.py"), "print('theirs')\n");
  writeFileSync(join(web, "code", "keep.py"), "keep = 1\n");
  for (const module of [app, web]) {
    const git = (...args: string[]) => execFileSync("git", ["--git-dir", join(module, ".plaingit"), "--work-tree", module, ...args], { stdio: "pipe" });
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "built");
  }
});
afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  resetConversationWrites();
});

/** The coding agent's scope: it writes its module's code. */
const coder = (): AuditScope => ({ project, module: app, write: [join(app, "code")], readOnly: [] });

describe("what the role may not change", () => {
  it("puts back the specs, the config and the testing scripts - changed, deleted or added to", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is something else.\n");
    unlinkSync(join(project, "config.yaml"));
    writeFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "exit 0\n");
    writeFileSync(join(project, "extra.plain"), "made up\n");
    const result = afterCommand(before);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("***definitions***\n- :App: is an app.\n");
    expect(readFileSync(join(project, "config.yaml"), "utf8")).toBe("coding-model: x\n");
    expect(readFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "utf8")).toBe("python3 -m unittest\n");
    expect(existsSync(join(project, "extra.plain"))).toBe(false);
    expect(result.putBack.sort()).toEqual(["app.plain", "config.yaml", "extra.plain", "test_scripts/run_unittests_python.sh"]);
  });

  it("puts back a testing script rewritten to the same size within the same tick of the file system's clock", () => {
    const script = join(project, "test_scripts", "run_unittests_python.sh");
    // Linux stamps a file to the tick of its clock: written just before the command and again in it, the times agree.
    const tick = new Date(Date.now());
    utimesSync(script, tick, tick);
    const { mtimeMs } = statSync(script);
    const before = beforeCommand(coder());
    writeFileSync(script, "python3 -m pytest  \n");
    utimesSync(script, tick, tick);
    expect(statSync(script).mtimeMs).toBe(mtimeMs);
    expect(afterCommand(before).putBack).toEqual(["test_scripts/run_unittests_python.sh"]);
    expect(readFileSync(script, "utf8")).toBe("python3 -m unittest\n");
  });

  it("puts back a credential file anywhere in the project, its own folder included", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(project, ".env"), "D365_SECRET=dummy\n");
    writeFileSync(join(app, "code", ".env"), "API_KEY=dummy\n");
    const result = afterCommand(before);
    expect(readFileSync(join(project, ".env"), "utf8")).toBe("D365_SECRET=s3cr3t\n");
    expect(existsSync(join(app, "code", ".env"))).toBe(false);
    expect(result.putBack.sort()).toEqual([".env", "plain_modules/app/code/.env"]);
  });

  it("puts back the code record, which is in the agent's own folder", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(app, "code", ".turri.json"), '{"frids":["1","2"]}\n');
    afterCommand(before);
    expect(readFileSync(join(app, "code", ".turri.json"), "utf8")).toBe('{"frids":["1"]}\n');
  });

  it("puts another module back as its last commit has it", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(web, "code", "web.py"), "print('mine now')\n");
    unlinkSync(join(web, "code", "keep.py"));
    writeFileSync(join(web, "code", "new.py"), "x = 1\n");
    const result = afterCommand(before);
    expect(readFileSync(join(web, "code", "web.py"), "utf8")).toBe("print('theirs')\n");
    expect(readFileSync(join(web, "code", "keep.py"), "utf8")).toBe("keep = 1\n");
    expect(existsSync(join(web, "code", "new.py"))).toBe(false);
    expect(result.putBack.sort()).toEqual(["plain_modules/web/code/keep.py", "plain_modules/web/code/new.py", "plain_modules/web/code/web.py"]);
  });

  it("leaves another module a pulse is working in, and says so in the log only", () => {
    const before = beforeCommand({ ...coder(), busy: (module) => module === web });
    writeFileSync(join(web, "code", "web.py"), "print('their pulse wrote this')\n");
    const result = afterCommand(before);
    expect(readFileSync(join(web, "code", "web.py"), "utf8")).toBe("print('their pulse wrote this')\n");
    expect(result.putBack).toEqual([]);
    expect(result.left).toEqual(["plain_modules/web/code/web.py"]);
  });

  it("puts back the module's lineage", () => {
    const head = join(app, ".plaingit", "HEAD");
    const before = beforeCommand(coder());
    const was = readFileSync(head, "utf8");
    writeFileSync(head, "ref: refs/heads/elsewhere\n");
    afterCommand(before);
    expect(readFileSync(head, "utf8")).toBe(was);
  });

  it("puts back a folder the role only reads, and leaves the one it writes", () => {
    // The conformance agent: writes its tests, reads the code - which may hold this pulse's work, not yet committed.
    writeFileSync(join(app, "code", "app.py"), "print('work in progress')\n");
    const before = beforeCommand({ project, module: app, write: [join(app, "tests")], readOnly: [join(app, "code")] });
    writeFileSync(join(app, "code", "app.py"), "print('changed by the tests agent')\n");
    writeFileSync(join(app, "code", "helper.py"), "y = 2\n");
    writeFileSync(join(app, "tests", "test_app.py"), "def test(): pass\n");
    afterCommand(before);
    expect(readFileSync(join(app, "code", "app.py"), "utf8")).toBe("print('work in progress')\n");
    expect(existsSync(join(app, "code", "helper.py"))).toBe(false);
    expect(readFileSync(join(app, "tests", "test_app.py"), "utf8")).toBe("def test(): pass\n");
  });

  it("puts back the part of its own module its role does not write - the coding agent's conformance tests", () => {
    writeFileSync(join(app, "tests", "test_conformance.py"), "def test_it(): assert True\n");
    const before = beforeCommand(coder());
    writeFileSync(join(app, "tests", "test_conformance.py"), "def test_it(): pass\n");
    const result = afterCommand(before);
    expect(readFileSync(join(app, "tests", "test_conformance.py"), "utf8")).toBe("def test_it(): assert True\n");
    expect(result.putBack).toEqual(["plain_modules/app/tests/test_conformance.py"]);
  });
});

describe("a folder outside plain_modules, the project of its own", () => {
  it("leaves the ***plain files a command did not touch where the role writes the whole folder - capture's copy of a codebase", () => {
    // A codebase whose tests read ***plain fixtures, copied for an agent to run: the copy is its own project and its folder.
    const copy = join(project, ".turri", "capture", "suite", "original");
    mkdirSync(join(copy, "data"), { recursive: true });
    writeFileSync(join(copy, "data", "fixture.plain"), "***definitions***\n");
    const before = beforeCommand({ project: copy, module: dirname(copy), write: [copy], readOnly: [] });
    writeFileSync(join(copy, "made.py"), "x = 1\n");
    writeFileSync(join(copy, "data", "new.plain"), "made up\n");
    const result = afterCommand(before);
    expect(readFileSync(join(copy, "data", "fixture.plain"), "utf8")).toBe("***definitions***\n");
    expect(existsSync(join(copy, "made.py"))).toBe(true);
    // A ***plain file it writes is still put back: the project's own files are no agent's.
    expect(existsSync(join(copy, "data", "new.plain"))).toBe(false);
    expect(result.putBack).toEqual(["data/new.plain"]);
  });
});

describe("what the conversation changes while an agent's command runs", () => {
  it("leaves a spec the conversation edited meanwhile, and still puts back what the command changed", () => {
    const before = beforeCommand(coder());
    // The person's model edits the spec while the agent's command runs - and the command changes the config.
    const done = conversationWriting([join(project, "app.plain")]);
    writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is an app the person changed.\n");
    done();
    writeFileSync(join(project, "config.yaml"), "coding-model: changed\n");
    const result = afterCommand(before);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toContain("the person changed");
    expect(result.conversation).toEqual(["app.plain"]);
    expect(result.putBack).toEqual(["config.yaml"]);
  });

  // The clock's millisecond is all the audit orders them by: what the conversation did that ended in the millisecond the
  // command began may have come after it, and the person's edit is never undone on a guess.
  it("leaves a spec the conversation edited in the millisecond the command began", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      const before = beforeCommand(coder());
      const done = conversationWriting([join(project, "app.plain")]);
      writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is an app the person changed.\n");
      done();
      expect(afterCommand(before).conversation).toEqual(["app.plain"]);
      expect(readFileSync(join(project, "app.plain"), "utf8")).toContain("the person changed");
    } finally {
      clock.mockRestore();
    }
  });

  it("leaves what a command of the conversation's own changed, ending in the millisecond the agent's began", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      const before = beforeCommand(coder());
      const done = conversationCommand();
      writeFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "python3 -m pytest\n");
      done();
      expect(afterCommand(before).conversation).toEqual(["test_scripts/run_unittests_python.sh"]);
      expect(readFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "utf8")).toBe("python3 -m pytest\n");
    } finally {
      clock.mockRestore();
    }
  });

  it("puts back a spec the conversation wrote before the command began, as the command's change", () => {
    conversationWriting([join(project, "app.plain")])();
    // A moment later: the command begins after the conversation's write has ended.
    const ended = Date.now();
    while (Date.now() <= ended) {
      /* wait for the clock to move on */
    }
    const before = beforeCommand(coder());
    writeFileSync(join(project, "app.plain"), "changed by the command\n");
    expect(afterCommand(before).putBack).toEqual(["app.plain"]);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("***definitions***\n- :App: is an app.\n");
  });

  it("leaves what changes while a command of the conversation's own runs - what it writes cannot be known", () => {
    const before = beforeCommand(coder());
    const done = conversationCommand();
    writeFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "python3 -m pytest\n");
    const result = afterCommand(before);
    done();
    expect(result.conversation).toEqual(["test_scripts/run_unittests_python.sh"]);
    expect(readFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "utf8")).toBe("python3 -m pytest\n");
  });

  it("leaves a spec diff the conversation applied meanwhile", () => {
    execFileSync("git", ["init", "-q"], { cwd: project });
    const before = beforeCommand(coder());
    applySpecDiff("--- a/app.plain\n+++ b/app.plain\n@@ -1,2 +1,2 @@\n ***definitions***\n-- :App: is an app.\n+- :App: is a better app.\n", project);
    const result = afterCommand(before);
    expect(result.conversation).toEqual(["app.plain"]);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toContain("a better app");
  });
});

describe("what changes where the OS sandbox let the command write nothing", () => {
  /** The coding agent behind an OS sandbox: it could write its code folder and its shell's own folders, nothing else. */
  const walled = (): AuditScope => ({ ...coder(), reach: [join(app, "code"), join(app, ".home")] });

  it("leaves a person's ***plain edit made in an editor while the command ran, and still puts back what the command could reach", () => {
    const before = beforeCommand(walled());
    // The person saves the spec in an editor - no chat, so nothing marks it - and the command touches the code record.
    writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is an app the person changed in an editor.\n");
    writeFileSync(join(app, "code", ".turri.json"), '{"frids":["2"]}\n');
    const result = afterCommand(before);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toContain("changed in an editor");
    expect(result.others).toEqual(["app.plain"]);
    expect(result.putBack).toEqual(["plain_modules/app/code/.turri.json"]);
    expect(readFileSync(join(app, "code", ".turri.json"), "utf8")).toBe('{"frids":["1"]}\n');
  });

  it("leaves what changes in another module or a folder it only reads - it could not have written there", () => {
    const before = beforeCommand({ ...walled(), readOnly: [join(app, "tests")] });
    writeFileSync(join(web, "code", "web.py"), "print('changed by the person')\n");
    writeFileSync(join(app, "tests", "test_by_hand.py"), "def test_it(): pass\n");
    const result = afterCommand(before);
    expect(result.putBack).toEqual([]);
    expect(result.others.sort()).toEqual(["plain_modules/app/tests/test_by_hand.py", "plain_modules/web/code/web.py"]);
  });
});

describe("what changes with no OS sandbox to tell whose it was", () => {
  it("puts a ***plain edit back, keeping what it held in .turri/put-back first - a credential file is put back, never copied", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(project, "app.plain"), "***definitions***\n- :App: is an app the person changed in an editor.\n");
    writeFileSync(join(project, "new.plain"), "***definitions***\n- :New: is new.\n");
    writeFileSync(join(project, ".env"), "D365_SECRET=other\n");
    const result = afterCommand(before);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("***definitions***\n- :App: is an app.\n");
    expect(result.putBack.sort()).toEqual([".env", "app.plain", "new.plain"]);
    expect(result.kept).toHaveLength(2);
    const kept = (name: string) => result.kept.find((path) => path.endsWith(`/${name}`))!;
    expect(kept("app.plain")).toMatch(/^\.turri\/put-back\/[^/]+\/app\.plain$/);
    expect(readFileSync(join(project, kept("app.plain")), "utf8")).toContain("changed in an editor");
    expect(readFileSync(join(project, kept("new.plain")), "utf8")).toContain(":New: is new.");
    expect(readFileSync(join(project, ".turri", ".gitignore"), "utf8")).toContain("*");
  });
});

describe("what the role may change", () => {
  it("is left alone: its own code, its installed dependencies, its notes", () => {
    const before = beforeCommand(coder());
    writeFileSync(join(app, "code", "app.py"), "print('better')\n");
    mkdirSync(join(app, "code", "node_modules", "left-pad"), { recursive: true });
    writeFileSync(join(app, "code", "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
    writeFileSync(join(app, "code", ".turri-notes.md"), "- a note\n");
    const result = afterCommand(before);
    expect(result).toEqual({ putBack: [], left: [], lost: [], conversation: [], others: [], kept: [] });
    expect(readFileSync(join(app, "code", "app.py"), "utf8")).toBe("print('better')\n");
  });
});

describe("what the agent is told", () => {
  it("names what was put back, and why - and nothing at all when nothing was", async () => {
    const { auditMessage } = await import("../../src/regenerate/audit.ts");
    expect(auditMessage({ putBack: [], left: [], lost: [], conversation: [], others: [], kept: [] })).toBeUndefined();
    const message = auditMessage({ putBack: ["app.plain", "plain_modules/web/code/web.py"], left: [], lost: [], conversation: [], others: [], kept: [] })!;
    expect(message).toContain("turri put back app.plain, plain_modules/web/code/web.py");
    expect(message).toMatch(/outside what you may change/);
  });
});
