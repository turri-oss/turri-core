import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Each module loaded first, in a process of its own, as `turri` and a host load them - not as vitest does, which loads
 * them in its own order and hides an import cycle that leaves a constant uninitialised when another module is first.
 */
const FIRST = [
  "src/api/session.ts",
  "src/api/plain.ts",
  "src/api/project.ts",
  "src/api/models.ts",
  "src/api/system.ts",
  "src/plain/index.ts",
  "src/project/index.ts",
  "src/ledger/index.ts",
  "src/models/index.ts",
  "src/sandbox/index.ts",
  "src/system/index.ts",
  "src/agent/index.ts",
  "src/plan/index.ts",
  "src/review/index.ts",
  "src/regenerate/index.ts",
  "src/conformance/index.ts",
  "src/skills/index.ts",
  "src/launch/index.ts",
  "src/pulses/index.ts",
  "src/capture/index.ts",
  "src/sentinel/index.ts",
  "src/chat/index.ts",
  "src/session/index.ts",
  "src/chat/extension.ts",
  "src/session/session.ts",
  "src/chat/chats.ts",
  "src/sentinel/sentinel.ts",
  "src/chat/sentinel-chat.ts",
  "src/agent/confine.ts",
  "src/project/records.ts",
  "src/agent/testing.ts",
  "src/agent/environment-error.ts",
];

describe("each module, loaded first in a process of its own", () => {
  it.each(FIRST)("loads %s", (file) => {
    const said = execFileSync(process.execPath, ["-e", `import("./${file}").then(() => console.log("loaded"), (error) => console.log("failed: " + error.message))`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
    });
    expect(said.trim().split("\n").at(-1)).toBe("loaded");
  });
});

/**
 * What an entry loads, in a process of its own: every package a module it reaches imports at its start. The ***plain
 * language is read with no agent runtime - an editor highlighting and checking .plain files loads no pi.
 */
describe("the packages an entry loads", () => {
  const loads = (file: string): string[] => {
    const script = `
      import { registerHooks } from "node:module";
      const packages = new Set();
      registerHooks({ resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        const at = resolved.url.lastIndexOf("/node_modules/");
        if (at >= 0) { const [scope, name] = resolved.url.slice(at + 14).split("/"); packages.add(scope.startsWith("@") ? scope + "/" + name : scope); }
        return resolved;
      } });
      await import("./${file}");
      console.log(JSON.stringify([...packages].sort()));`;
    const said = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
    return JSON.parse(said.trim().split("\n").at(-1)!) as string[];
  };

  it("reads the ***plain language with no pi", () => {
    const packages = loads("src/api/plain.ts");
    expect(packages).toContain("js-yaml");
    expect(packages).not.toContain("@earendil-works/pi-coding-agent");
  });

  it("tells the core's version and the Node check with no pi - doctor loads it as it runs", () => {
    expect(loads("src/api/system.ts")).not.toContain("@earendil-works/pi-coding-agent");
  });
});

/**
 * Importing the core changes nothing of the process that imports it: no exit or signal handler of turri's - a SIGINT
 * listener would end Node's own exit on ctrl+c for an editor's extension host - until turri starts something that needs
 * one. pi, loaded first, sets its own (signal-exit): those are pi's, as they are for any front end that loads it.
 */
describe("an entry, imported", () => {
  const SIGNALS = ["exit", "SIGINT", "SIGTERM", "SIGHUP"];
  it.each(["src/api/session.ts", "src/api/plain.ts", "src/api/project.ts", "src/api/models.ts", "src/api/system.ts"])("sets no exit or signal listener of its own: %s", (file) => {
    const script = `
      const count = () => ${JSON.stringify(SIGNALS)}.map((name) => process.listenerCount(name));
      await import("@earendil-works/pi-coding-agent");
      const before = count();
      await import("./${file}");
      console.log(JSON.stringify({ before, after: count() }));`;
    const said = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
    const { before, after } = JSON.parse(said.trim().split("\n").at(-1)!) as { before: number[]; after: number[] };
    expect(after).toEqual(before);
  });
});
