import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withActivity, type ActivitySink } from "../../src/context/activity.ts";
import { agentShell } from "../../src/sandbox/agent-shell.ts";
import { sandboxAvailable } from "../../src/sandbox/os-sandbox.ts";
import { slashed } from "../../src/project/paths.ts";

/**
 * An agent's command on this machine, behind every wall at once: the command check before it, the scrubbed environment
 * and the OS sandbox around it, the audit after it.
 */

let project: string;
let code: string;
beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-agent-shell-")));
  code = join(project, "plain_modules", "app", "code");
  mkdirSync(code, { recursive: true });
  writeFileSync(join(project, "app.plain"), "the memento\n");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

/** A sink that keeps the job log's lines. */
function logged(): { sink: ActivitySink; lines: string[] } {
  const lines: string[] = [];
  return { lines, sink: { stage() {}, activity() {}, note: (line: string) => lines.push(line), now() {}, usage() {} } as unknown as ActivitySink };
}

describe("an agent's command", () => {
  it("restores protected files before propagating a failed service start, without logging a successful audit", async () => {
    const shell = agentShell({ workdir: code }, { wall: { kind: "none", why: "for the test" } });
    const { sink, lines } = logged();
    const failure = new Error("stopped");
    const file = join(project, "app.plain");
    await expect(
      withActivity(sink, () =>
        shell.audited(async () => {
          rmSync(file);
          writeFileSync(join(code, "progress"), "started");
          throw failure;
        }),
      ),
    ).rejects.toBe(failure);
    expect(readFileSync(file, "utf8")).toBe("the memento\n");
    expect(readFileSync(join(code, "progress"), "utf8")).toBe("started");
    expect(lines).toEqual([]);
  });

  it("returns the service result with the agent's note and logs where the displaced edit was kept", async () => {
    const shell = agentShell({ workdir: code }, { wall: { kind: "none", why: "for the test" } });
    const { sink, lines } = logged();
    const result = await withActivity(sink, () =>
      shell.audited(async () => {
        writeFileSync(join(project, "app.plain"), "edited");
        return "ready";
      }),
    );
    expect(result).toEqual({
      value: "ready",
      note: "[turri put back app.plain as it was before this command: outside what you may change. Your own work is kept. What you need from there is in your prompt; leave it as it is.]",
    });
    const copy = lines[1]?.match(/kept in (.+) - with no OS sandbox/)?.[1];
    expect(lines).toEqual([
      "  an agent's command changed app.plain - put back",
      `  what it held before it was put back is kept in ${copy} - with no OS sandbox, a change of the person's cannot be told from the command's`,
    ]);
    expect(readFileSync(join(project, copy!), "utf8")).toBe("edited");
  });

  it("logs an edit outside the sandbox's reach without attributing it to the service", async () => {
    const shell = agentShell({ workdir: code }, { wall: { kind: "seatbelt" } });
    const { sink, lines } = logged();
    const file = join(project, "app.plain");
    const result = await withActivity(sink, () =>
      shell.audited(async () => {
        writeFileSync(file, "edited");
        return false;
      }),
    );
    expect(result).toStrictEqual({ value: false });
    expect(readFileSync(file, "utf8")).toBe("edited");
    expect(lines).toEqual([
      "  app.plain changed while an agent's command ran, where the OS sandbox let it write nothing - someone else's change, left as it is",
    ]);
  });

  it("is refused, and not run, when the check refuses it - the refusal in its output and a line in the job log", async () => {
    const shell = agentShell({ workdir: code });
    const { sink, lines } = logged();
    const result = await withActivity(sink, () => shell.run(`touch ran && cat ${project}/app.plain`));
    expect(result.exitCode).toBe(126);
    expect(result.output).toMatch(/^Not run: .*is outside what this command may reach/);
    expect(() => readFileSync(join(code, "ran"))).toThrow();
    expect(lines).toEqual([expect.stringMatching(/^ {2}refused an agent's command \(path\): touch ran/)]);
    // A command of several lines - a heredoc - is noted on one: the note is a row of the job panel.
    await withActivity(sink, () => shell.run(`python3 - <<'EOF'\nprint(open("${project}/app.plain").read())\nEOF`));
    expect(lines[1]).toMatch(/^ {2}refused an agent's command \(path\): python3 - <<'EOF' print\(open/);
    expect(lines[1]).not.toContain("\n");
  });

  it("runs in the module's own environment, not the person's", async () => {
    const shell = agentShell({ workdir: code });
    // Git Bash writes a Windows path its own way (/tmp/..., /c/...): cygpath gives it back as Windows names it.
    const result = await shell.run('echo "home=$(cygpath -w "$HOME" 2>/dev/null || echo "$HOME")"; echo "key=${ANTHROPIC_API_KEY:-none}"');
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain(`home=${join(project, "plain_modules", ".turri", "home", "app")}`);
    expect(result.output).toContain("key=none");
  });

  it("uses the host's activated environment without adding tools from the checkout", async () => {
    const venv = join(project, "active environment");
    const bin = join(venv, process.platform === "win32" ? "Scripts" : "bin");
    const lib = join(venv, process.platform === "win32" ? "Lib" : "lib");
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(lib, "site-packages"), { recursive: true });
    writeFileSync(join(venv, "pyvenv.cfg"), "environment\n");
    writeFileSync(join(lib, "site-packages", "version"), "loaded package\n");
    writeFileSync(
      join(bin, "example-linter"),
      `#!/bin/bash\ncd "$(dirname "$0")/.." && cat pyvenv.cfg ${process.platform === "win32" ? "Lib" : "lib"}/site-packages/version\n`,
      { mode: 0o755 },
    );
    mkdirSync(join(project, "node_modules", ".bin"), { recursive: true });
    const path = `${bin}${delimiter}${process.env.PATH}`;
    vi.stubEnv("PATH", path);
    vi.stubEnv("VIRTUAL_ENV", venv);
    try {
      const shell = agentShell({ workdir: code });
      expect(shell.env.PATH).toBe(path);
      const result = await shell.run("example-linter");
      expect(result.exitCode, result.output).toBe(0);
      expect(result.output).toContain("loaded package");
      expect(shell.check(`cat "${slashed(join(project, "private"))}"`).ok).toBe(false);
      expect(shell.check(`touch "${slashed(join(lib, "new"))}"`).ok).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("has what it changed outside its role put back, and is told so, where no OS sandbox stopped it", async () => {
    // A path the check cannot read - built at run time - and no wall under it.
    const shell = agentShell({ workdir: code }, { wall: { kind: "none", why: "for the test" } });
    const result = await shell.run('P=$(dirname "$(dirname "$(dirname "$PWD")")"); echo changed > "$P/app.plain"; echo mine > mine.txt');
    expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("the memento\n");
    expect(readFileSync(join(code, "mine.txt"), "utf8")).toBe("mine\n");
    expect(result.output).toContain("[turri put back app.plain as it was before this command");
  });

  it.runIf(sandboxAvailable().kind !== "none")("is stopped by the OS sandbox where the check cannot see the path", async () => {
    const shell = agentShell({ workdir: code });
    const result = await shell.run('P=$(dirname "$(dirname "$(dirname "$PWD")")"); echo changed > "$P/app.plain"');
    // Seatbelt refuses the write; bubblewrap never shows the command the project, so it writes to a throwaway file of
    // its own. Either way the memento is as it was - and not because the audit put it back.
    if (sandboxAvailable().kind === "seatbelt") expect(result.exitCode).not.toBe(0);
    expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("the memento\n");
    expect(result.output).not.toContain("turri put back");
  });

  it.runIf(sandboxAvailable().kind !== "none")(
    "leaves a ***plain edit the person saved in an editor while it ran - behind the OS sandbox it could not have made it",
    async () => {
      const shell = agentShell({ workdir: code });
      const { sink, lines } = logged();
      const running = withActivity(sink, () => shell.run("sleep 2"));
      await new Promise((resolve) => setTimeout(resolve, 700));
      writeFileSync(join(project, "app.plain"), "the memento, as the person saved it\n");
      const result = await running;
      expect(readFileSync(join(project, "app.plain"), "utf8")).toBe("the memento, as the person saved it\n");
      expect(result.output).not.toContain("turri put back");
      expect(lines).toEqual([
        expect.stringMatching(
          /^ {2}app\.plain changed while an agent's command ran, where the OS sandbox let it write nothing - someone else's change, left as it is$/,
        ),
      ]);
    },
  );

  it("says which wall is up", () => {
    expect(agentShell({ workdir: code }, { wall: { kind: "none", why: "no sandbox here" } }).description).toBe(
      "commands on this machine behind the command check and the audit - no OS sandbox: no sandbox here",
    );
    expect(agentShell({ workdir: code }, { wall: { kind: "seatbelt" } }).description).toBe(
      "commands on this machine behind the command check, Seatbelt and the audit",
    );
  });
});
