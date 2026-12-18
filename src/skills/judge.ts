import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { ask, BEGIN, createJudge } from "../agent/index.ts";
import { JobStoppedError } from "../context/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { createVerdictTool, type Verdict } from "./tools.ts";
import type { ReviewSpec } from "./skill.ts";

export interface JudgeResult {
  index: number;
  model: string;
  verdict: Verdict | undefined;
  /** Why it gave no verdict, when its turn failed. */
  error?: string;
}

export interface GateOutcome {
  passed: boolean;
  results: JudgeResult[];
  /** Feedback handed back to the executor on retry. Empty when the gate passed. */
  critique: string;
}

function judgePrompt(rubric: string, artifactPath: string, artifact: string): string {
  return renderPrompt("skills/judge", { rubric, path: artifactPath, artifact });
}

export async function runGate(opts: {
  cwd: string;
  review: ReviewSpec;
  rubric: string;
  artifactPath: string;
  artifact: string;
  executor: AgentSession;
  /** Used when the gate does not name a model - normally the conversation's. */
  defaultModel?: string;
  onJudgeStart?: (index: number, model: string) => void;
}): Promise<GateOutcome> {
  const { review } = opts;

  const results = await Promise.all(
    Array.from({ length: review.judges }, async (_, index): Promise<JudgeResult> => {
      let captured: Verdict | undefined;
      const { session, modelNote } = await createJudge({
        cwd: opts.cwd,
        verdictTool: createVerdictTool((v) => {
          captured = v;
        }),
        modelSpec: review.model ?? opts.defaultModel,
        borrowAuthFrom: opts.executor,
        extraTools: review.judgeTools,
        task: judgePrompt(opts.rubric, opts.artifactPath, opts.artifact),
      });
      opts.onJudgeStart?.(index, modelNote);
      try {
        await ask(session, BEGIN);
      } catch (error) {
        // Stopped: the run unwinds. Anything else - its model refused, the provider failed - is a judge that gave no
        // verdict, which counts as a fail, not a run that ends.
        if (error instanceof JobStoppedError) throw error;
        return { index, model: modelNote, verdict: undefined, error: error instanceof Error ? error.message : String(error) };
      } finally {
        session.dispose();
      }
      return { index, model: modelNote, verdict: captured };
    }),
  );

  // A judge that returned no verdict counts as a fail. Silence is not consent.
  const passes = results.filter((r) => r.verdict?.verdict === "pass").length;
  const passed =
    review.quorum === "all"
      ? passes === results.length
      : review.quorum === "majority"
        ? passes * 2 > results.length
        : passes > 0;

  const critique = passed
    ? ""
    : results
        .flatMap((r) => {
          if (!r.verdict) {
            const why = r.error !== undefined ? ` - it failed: ${r.error.split("\n")[0]!.slice(0, 300)}` : "";
            return [`- judge ${r.index + 1} returned no verdict${why}; treat as a failure and re-check the rubric yourself`];
          }
          return r.verdict.violations.map((v) => `- [${v.criterion}] found: ${v.evidence} -> ${v.fix}`);
        })
        .filter((line, i, all) => all.indexOf(line) === i)
        .join("\n");

  return { passed, results, critique };
}
