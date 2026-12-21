import { existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { runAsk } from "../agent/index.ts";
import { type TurriCore, type SkillProgress, sessionLoop } from "../chat/index.ts";
import { TurriError, projectModels, readProjectConfig, formatModelChoice, skillRunDir } from "../project/index.ts";
import { type Skill, discoverSkills, loadSkill, runSkill } from "../skills/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import type { SkillStep, SkillRunOptions, Frontend, SkillResult, SkillReport } from "./contracts.ts";
import { frontendDialogs, askYesNo } from "./dialogs.ts";
import { listenerThrew } from "./session-events.ts";

/** A skill's steps, each with its gate, as a front end shows them. */
export function stepsOf(skill: Skill): SkillStep[] {
  return skill.steps.map((step): SkillStep => {
    const gate = step.gate;
    const review = gate?.review;
    return {
      name: step.name,
      ...(step.about !== undefined ? { about: step.about } : {}),
      ...(review !== undefined
        ? {
            gate: {
              rubric: review.rubric,
              judges: review.judges,
              quorum: review.quorum,
              onFail: review.onFail,
              maxRetries: review.maxRetries,
              ...(gate!.continuous !== undefined ? { continuous: { rubric: gate!.continuous.rubric, judges: gate!.continuous.judges } } : {}),
            },
          }
        : {}),
    };
  });
}

/** The skill `skills.run` is asked for: one of the catalogue's by name, or the one in a folder. */
function skillAsked(cwd: string, which: string | { dir: string }): Skill {
  if (typeof which === "string") {
    const skill = discoverSkills(PACKAGE_ROOT, cwd).skills.find((each) => each.name === which);
    if (skill === undefined) throw new TurriError("not-found", `There is no skill ${which}.`);
    return skill;
  }
  const dir = resolve(cwd, which.dir);
  if (!existsSync(join(dir, "SKILL.md"))) throw new TurriError("not-found", `There is no SKILL.md in ${dir}.`);
  try {
    return loadSkill(dir);
  } catch (error) {
    throw new TurriError("refused", error instanceof Error ? error.message : String(error), { cause: error });
  }
}

/** A skill run outside any chat: its questions and escalations put through the front end, its progress as events. */
export async function runSkillOutsideChats(
  core: TurriCore,
  which: string | { dir: string },
  options: SkillRunOptions,
  ask: Frontend["ask"],
  progress: (progress: SkillProgress | null) => void,
): Promise<SkillResult> {
  const { cwd } = core;
  const skill = skillAsked(cwd, which);
  const phases = skill.steps.map((step) => step.name);
  const models = projectModels(readProjectConfig(cwd));
  const model = options.model ?? formatModelChoice(skill.model === "coding" ? models.coding : models.harness);
  const io = ask !== undefined ? frontendDialogs(ask, undefined) : undefined;
  const runDir = skillRunDir(cwd, skill.name);
  // What the run says, to the caller as it says it: a caller's throw is a warning, never the run's end.
  const tell = (report: SkillReport) => {
    try {
      options.onReport?.(report);
    } catch (error) {
      listenerThrew(error);
    }
  };
  // A step's artifact comes as it ends, and the judges' verdicts after the gate that asked them: the last step's, the last gate's.
  let stepping = "";
  let gating = "";
  progress({ skill: skill.name, phases, current: -1, attempt: 1 });
  tell({ kind: "start", skill: skill.name, steps: stepsOf(skill) });
  try {
    const result = await runSkill({
      skillDir: skill.dir,
      cwd,
      runDir,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      ...(options.context !== undefined ? { context: options.context } : {}),
      ...(model !== undefined ? { model } : {}),
      regenerationQueue: sessionLoop(core),
      report: {
        step: (step, attempt) => {
          stepping = step;
          progress({ skill: skill.name, phases, current: phases.indexOf(step), attempt });
          tell({ kind: "step", step, attempt });
        },
        artifact: (path, body) => tell({ kind: "artifact", step: stepping, path, body }),
        livePass: (step, scope, findings) => tell({ kind: "livePass", step, scope, findings }),
        liveReview: (step, passes, findings) => tell({ kind: "liveReview", step, passes, findings }),
        gate: (step, judges) => {
          gating = step;
          tell({ kind: "gate", step, judges });
        },
        judge: (index, model, verdict, violations) =>
          tell({ kind: "judge", step: gating, judge: index, model, verdict: verdict === "pass" || verdict === "fail" ? verdict : "none", violations }),
        outcome: (step, decision, critique) => tell({ kind: "outcome", step, decision, critique }),
      },
      ...(io !== undefined ? { askUser: (request) => runAsk(request, io) } : {}),
      escalate: async ({ question, critique }) =>
        ask !== undefined ? (await askYesNo(ask, undefined, `Review gate: ${skill.name} - ${question}`, critique)) === true : false,
    });
    return { ok: result.ok, artifacts: result.artifacts, output: result.output, runDir };
  } finally {
    progress(null);
  }
}
