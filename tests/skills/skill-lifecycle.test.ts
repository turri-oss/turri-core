import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { currentStopSignal, JobStoppedError } from "../../src/context/index.ts";
import type { RunSkillOptions } from "../../src/skills/genome.ts";

const events: string[] = [];
const ask = vi.fn<() => Promise<string>>();
vi.mock("../../src/agent/pi.ts", () => ({
  ask,
  createExecutor: async ({ resumeFrom }: { resumeFrom?: string }) => {
    events.push(resumeFrom ?? "new");
    let emit: (event: unknown) => void;
    return {
      sessionFile: "saved.jsonl",
      subscribe: (listener: typeof emit) => {
        emit = listener;
      },
      steer: async (text: string) => {
        const user = (content: unknown) => emit({ type: "message_start", message: { role: "user", content } });
        user("unrelated");
        user([{ type: "text", text: text.slice(0, 2) }, { type: "image" }, { type: "text", text: text.slice(2) }]);
        user(text);
      },
      dispose: () => events.push("dispose"),
    };
  },
}));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-run-"));
  events.length = 0;
  ask.mockReset().mockResolvedValue(" final answer ");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function options(metadata = ""): RunSkillOptions {
  writeFileSync(
    join(root, "SKILL.md"),
    `---
name: draft
description: Drafts and summarises.
${metadata}
---
## Steps
### plan
Make a plan.
### summary
Summarise it.
`,
  );
  return {
    skillDir: root,
    cwd: root,
    runDir: join(root, "run"),
    report: { step: (name, attempt) => events.push(`${name}:${attempt}`), artifact: vi.fn(), gate: vi.fn(), judge: vi.fn(), outcome: vi.fn() },
    messages: {
      open: (tell) => {
        events.push(tell ? "open" : "close");
        tell?.("go ahead");
      },
      read: (text) => events.push(`read:${text}`),
    },
    escalate: async () => false,
  };
}

it("closes messages before disposal on cancellation and resumes only the interrupted step with its session and prior artifact", async () => {
  const { runSkill, interruptedRun } = await import("../../src/skills/genome.ts");
  const opts = options("metadata:\n  questioning: [summary]");
  const stop = new AbortController();
  const askUser = vi.fn(async () => "light");
  ask.mockResolvedValueOnce("plan text").mockImplementationOnce(async () => {
    stop.abort();
    if (currentStopSignal()?.aborted) throw new JobStoppedError();
    return "unexpected";
  });
  await expect(runSkill({ ...opts, askUser, signal: stop.signal })).rejects.toBeInstanceOf(JobStoppedError);
  expect(interruptedRun(opts.runDir, "draft")?.step).toBe("summary");
  expect(events).toEqual(["new", "open", "read:go ahead", "plan:1", "summary:1", "close", "dispose"]);
  events.length = 0;
  await expect(runSkill({ ...opts, askUser, resume: true })).resolves.toMatchObject({
    ok: true,
    artifacts: { plan: "plan text", summary: "final answer" },
    output: "final answer",
  });
  expect(events).toEqual(["saved.jsonl", "open", "read:go ahead", "summary:1", "close", "dispose"]);
  expect(askUser).toHaveBeenCalledTimes(1);
  expect(interruptedRun(opts.runDir, "draft")).toBeUndefined();
  await expect(runSkill({ ...opts, resume: true })).rejects.toThrow("finished; there is nothing to resume");
});

it.each([true, false])("advances past a missing artifact only with the person's approval (%s)", async (approved) => {
  const { runSkill } = await import("../../src/skills/genome.ts");
  writeFileSync(join(root, "rubric.md"), "Check the plan.");
  const opts = options(`metadata:
  gates:
    - after: plan
      review:
        rubric: ./rubric.md
        on_fail: escalate`);
  const escalate = vi.fn(async () => approved);
  const result = await runSkill({ ...opts, escalate });
  expect(escalate).toHaveBeenCalledWith(expect.objectContaining({ step: "plan", artifact: "", critique: expect.stringContaining("write_artifact") }));
  expect(result.ok).toBe(approved);
  expect(result.output).toBe(approved ? "final answer" : "");
  expect(events.includes("summary:1")).toBe(approved);
  if (!approved) await expect(runSkill({ ...opts, resume: true })).rejects.toThrow("was stopped; there is nothing to resume");
});
