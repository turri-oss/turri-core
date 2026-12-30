import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { registerSecrets, withActivity, type ActivitySink, type TranscriptEntry } from "../../src/context/index.ts";
import { forgetSecretsForTests } from "../../src/context/masking.ts";
import { debugDir, debugDirFor, debugLogOf, logStamp, startDebugLog, type DebuggedSession } from "../../src/ledger/debug-log.ts";
import { canonicalPath } from "../../src/system/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "turri-debug-log-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakeSession(overrides: Partial<Omit<DebuggedSession, "subscribe">> = {}) {
  const listeners: Array<(event: AgentSessionEvent) => void> = [];
  const session: DebuggedSession = {
    subscribe(listener) {
      listeners.push(listener);
      return () => {
        const idx = listeners.indexOf(listener);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
    ...overrides,
  };
  return {
    session,
    emit(event: unknown) {
      for (const listener of [...listeners]) {
        listener(event as AgentSessionEvent);
      }
    },
    listenerCount: () => listeners.length,
  };
}

function makeSink(job?: { id: string; kind: string; summary: string }) {
  const activities: string[] = [];
  const transcripts: TranscriptEntry[] = [];
  const sink: ActivitySink = {
    stage() {},
    activity(line) {
      activities.push(line);
    },
    now() {},
    usage() {},
    transcript(entry) {
      transcripts.push(entry);
    },
    ...(job !== undefined ? { job } : {}),
  };
  return { sink, activities, transcripts };
}

afterEach(() => {
  forgetSecretsForTests();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("start-debug-log", () => {
  it("resolves debug directories for project, plain_modules and external build folders", () => {
    const root = makeTempDir();
    const project = join(root, "proj");
    const moduleCode = join(project, "plain_modules", "app", "code");
    mkdirSync(moduleCode, { recursive: true });

    expect(canonicalPath(debugDir(project))).toBe(canonicalPath(join(project, ".turri", "debug")));
    expect(canonicalPath(debugDirFor(project))).toBe(canonicalPath(join(project, ".turri", "debug")));
    expect(canonicalPath(debugDirFor(moduleCode))).toBe(canonicalPath(join(project, ".turri", "debug")));

    const externalBuild = resolve(sep, "standalone", "build");
    expect(debugDirFor(externalBuild)).toBe(join(resolve(sep, "standalone"), ".turri", "debug"));

    expect(logStamp()).toMatch(/^\[\d{2}:\d{2}:\d{2}\.\d{3}\]$/);
  });

  it("gates on job or debug mode, formats headers, masks secrets and handles errors without throwing", async () => {
    const root = makeTempDir();
    const project = join(root, "proj");
    mkdirSync(join(project, "plain_modules"), { recursive: true });
    writeFileSync(join(project, "config.turri.yaml"), "debug: false\n", "utf8");

    const { session } = makeFakeSession({
      model: { provider: "openai", id: "gpt-5" },
      thinkingLevel: "high",
      systemPrompt: "Rules with secret-token-123",
      sessionFile: "/tmp/s.jsonl",
    });

    // Neither job nor debug mode -> undefined.
    expect(startDebugLog(session, { cwd: project, label: "test agent" })).toBeUndefined();
    expect(debugLogOf(session)).toBeUndefined();

    // Enable debug mode and register secret.
    writeFileSync(join(project, "config.turri.yaml"), "debug: true\n", "utf8");
    registerSecrets({ SECRET: "secret-token-123" });

    const { sink, activities, transcripts } = makeSink();
    const log = await withActivity(sink, async () =>
      startDebugLog(session, {
        cwd: project,
        label: "  test / agent!!  ",
        tools: ["read", "write"],
      }),
    );

    expect(log).toBeDefined();
    expect(debugLogOf(session)).toBe(log);
    expect(log!.file.endsWith("-test-agent.log")).toBe(true);
    expect(transcripts).toEqual([{ kind: "stage", text: `debug log: ${log!.file}` }]);

    log!.prompt("Hello secret-token-123");
    log!.note("Ready");

    const text = readFileSync(log!.file, "utf8");
    expect(text).toContain("turri debug log ·   test / agent!!  \n");
    expect(text).toContain("job       none - run from the command line, or waited on\n");
    expect(text).toContain("model     openai/gpt-5 · thinking high\n");
    expect(text).toContain("tools     read, write\n");
    expect(text).toContain("======================== system prompt ========================\nRules with [SECRET]\n");
    expect(text).toContain("prompt 1 · ");
    expect(text).toContain("Hello [SECRET]\n");
    expect(text).toContain("] Ready\n");

    // Creation failure reports activity and returns undefined without replacing prior log.
    const blocked = join(root, "blocked");
    mkdirSync(join(blocked, "plain_modules"), { recursive: true });
    writeFileSync(join(blocked, "config.turri.yaml"), "debug: true\n", "utf8");
    writeFileSync(join(blocked, ".turri"), "file-blocking-dir", "utf8");

    const failed = await withActivity(sink, async () => startDebugLog(session, { cwd: blocked, label: "x" }));
    expect(failed).toBeUndefined();
    expect(debugLogOf(session)).toBe(log);
    expect(activities.some((line) => line.startsWith("debug log not started:"))).toBe(true);
  });
});

describe("trace-response and trace-tools", () => {
  it("streams thinking and reply blocks, assistant stop details, retries, compaction and diagnostics", async () => {
    const project = join(makeTempDir(), "proj");
    mkdirSync(join(project, "plain_modules"), { recursive: true });
    const { sink } = makeSink({ id: "j1", kind: "regenerate", summary: "app.plain" });
    const { session, emit } = makeFakeSession();

    const log = await withActivity(sink, async () => startDebugLog(session, { cwd: project, label: "coder" }));
    expect(log).toBeDefined();

    // Thinking only at end; reply streamed as delta and repeated at end.
    emit({ type: "message_update", message: {}, assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } });
    emit({
      type: "message_update",
      message: {},
      assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "idea" },
    });
    emit({ type: "message_update", message: {}, assistantMessageEvent: { type: "text_start", contentIndex: 1 } });
    emit({
      type: "message_update",
      message: {},
      assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "yes" },
    });
    emit({
      type: "message_update",
      message: {},
      assistantMessageEvent: { type: "text_end", contentIndex: 1, content: "yes" },
    });

    // Assistant message_end with usage, cost and error + cut-off tool call.
    emit({
      type: "message_end",
      message: {
        role: "assistant",
        stopReason: "length",
        errorMessage: "truncated",
        usage: { input: 100, output: 50, cacheRead: 10, cacheWrite: 5, cost: { total: 0.12345 } },
        content: [{ type: "toolCall", name: "edit", arguments: { path: "a.ts", text: "line1\nline2" } }],
      },
    });

    // Retries and compaction.
    emit({
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 1500,
      errorMessage: "rate limit",
    });
    emit({ type: "auto_retry_end", success: false, attempt: 1, finalError: "still limited" });
    emit({ type: "compaction_start", reason: "threshold" });
    emit({ type: "compaction_end", reason: "threshold", result: undefined, aborted: false, willRetry: false });

    // Non-assistant message_end and unrelated events are ignored.
    emit({ type: "message_end", message: { role: "user", content: "ignored" } });
    emit({ type: "agent_start" });

    // Malformed event that throws during formatting logs an in-log diagnostic without crashing.
    emit({ type: "message_update", message: {}, assistantMessageEvent: null });

    const text = readFileSync(log!.file, "utf8");
    expect(text).toContain("] thinking\nidea\n");
    expect(text).toContain("] reply\nyes\n");
    expect(text.match(/yes/g)).toHaveLength(1);
    expect(text).toContain("end of response · stop: length · tokens: 100 in, 50 out, 10 cache read, 5 cache write · $0.1235\n");
    expect(text).toContain("] error: truncated\n");
    expect(text).toContain("(cut off, not run) → edit\n  path: a.ts\n  text:\n    line1\n    line2\n");
    expect(text).toContain("provider retry 1 of 3 in 1.5s: rate limit\n");
    expect(text).toContain("provider retry gave up: still limited\n");
    expect(text).toContain("compacting the context (threshold)\n");
    expect(text).toContain("compaction done\n");
    expect(text).toContain("(an event could not be logged:");
  });

  it("matches concurrent tool completions once, formats non-object args and non-text results", async () => {
    const project = join(makeTempDir(), "proj");
    mkdirSync(join(project, "plain_modules"), { recursive: true });
    const { sink } = makeSink({ id: "j2", kind: "regenerate", summary: "app.plain" });
    const { session, emit } = makeFakeSession();

    const log = await withActivity(sink, async () => startDebugLog(session, { cwd: project, label: "tools" }));
    expect(log).toBeDefined();

    emit({ type: "tool_execution_start", toolCallId: "c1", toolName: "read", args: { path: "a" } });
    emit({ type: "tool_execution_start", toolCallId: "c2", toolName: "list", args: { path: "b" } });
    emit({
      type: "tool_execution_end",
      toolCallId: "c2",
      toolName: "list",
      isError: false,
      result: { content: [{ type: "text", text: "files" }, { type: "image" }] },
    });
    emit({
      type: "tool_execution_end",
      toolCallId: "c1",
      toolName: "read",
      isError: true,
      result: { content: [{ type: "text", text: "body" }] },
    });
    // Unmatched completion omits #n and duration.
    emit({
      type: "tool_execution_end",
      toolCallId: "c1",
      toolName: "read",
      isError: false,
      result: { ok: true },
    });

    const text = readFileSync(log!.file, "utf8");
    const listEnd = text.indexOf("← #2 list done · ");
    const readEnd = text.indexOf("← #1 read failed · ");
    expect(listEnd).toBeGreaterThan(-1);
    expect(readEnd).toBeGreaterThan(listEnd);
    expect(text).toContain("    files\n    [image content]\n");
    expect(text).toContain("    body\n");
    expect(text).toContain('← read done\n    {"ok":true}\n');
  });
});
