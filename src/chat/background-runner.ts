import { relative, basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { skillRunDelivery, runDetails, failedTask, BACKGROUND_NOTE, doneLine, ownChanges, startedText } from "./background-skills.ts";
import { conversationContext } from "./chat-ask.ts";
import { backgroundSkillQueue, backgroundSkillRuns, skillCwd, backgroundSkillFor, jobModel, conversationModel } from "./chat-state.ts";
import type { ChatLink } from "./chat-contracts.ts";
import { JobStoppedError } from "../context/index.ts";
import {
  type ScriptKind,
  scriptKindOfSkill,
  slashed,
  configModuleFor,
  projectDirOf,
  moduleConfigFile,
  CONFIG_FILE,
  withConfigModule,
  skillRunDir,
} from "../project/index.ts";
import { writingScript } from "../pulses/index.ts";
import { type SkillCatalogue, type Reporter, runSkill } from "../skills/index.ts";
import { plainEditableFiles, captureConsole, changedFiles } from "../agent/index.ts";

type BackgroundStart = { text: string; details: { background: true; started?: false } & ReturnType<typeof runDetails> };

/** Queue background work by project and skill. A queued testing script holds its modules even before it starts. */
export function backgroundRunner(pi: ExtensionAPI, link: ChatLink, contextNow: () => ExtensionContext | undefined, cwd: string) {
  // A skill that runs in the background: started, and the turn goes on; its end comes back to this chat once it is idle.
  const skillRunEnds = skillRunDelivery(pi, link, contextNow);
  pi.on("session_shutdown", (event) => {
    if (event.reason !== "quit") return;
    for (const waiting of backgroundSkillQueue.values()) for (const run of waiting.splice(0)) run.drop();
    for (const controller of backgroundSkillRuns.values()) controller.abort();
  });
  const startInBackground = (
    skill: SkillCatalogue["skills"][number],
    params: { context?: string },
    plainFile: string | undefined,
    ctx: ExtensionContext,
  ): BackgroundStart => {
    // A module of another project - a capture's - has its skill run there: what it writes is that project's.
    const where = skillCwd(cwd, plainFile);
    const key = `${where}\0${skill.name}`;
    const kind = scriptKindOfSkill(skill.name);
    const shown = plainFile !== undefined ? slashed(relative(cwd, plainFile)) || basename(plainFile) : undefined;
    if (backgroundSkillRuns.has(key)) {
      return queueModule({ key, name: skill.name, kind, shown }, cwd, plainFile, skillRunEnds, () => startInBackground(skill, params, plainFile, ctx));
    }
    const model = skill.model === "coding" ? jobModel(ctx, undefined, plainFile) : conversationModel(ctx);
    const configModule = plainFile !== undefined ? configModuleFor(plainFile) : undefined;
    const written = holdScript(cwd, kind, plainFile, configModule);
    const controller = new AbortController();
    backgroundSkillRuns.set(key, controller);
    backgroundSkillFor.set(key, plainFile);
    const context = [
      conversationContext(ctx, params.context),
      shown !== undefined
        ? `It is for ${shown}${configModule !== undefined ? `, built with ${moduleConfigFile(configModule)} over ${CONFIG_FILE}` : ""}.`
        : undefined,
      BACKGROUND_NOTE,
    ]
      .filter((part) => part !== undefined && part.trim() !== "")
      .join("\n\n");
    const filesBefore = plainEditableFiles(where);
    const writes = ["write", "edit", "bash"].some((tool) => skill.allowedTools.includes(tool));
    const quiet: Reporter = { step: () => {}, artifact: () => {}, gate: () => {}, judge: () => {}, outcome: () => {} };
    const about = runDetails(kind, shown);
    const end = (ended: { ok: true; changed: string[] } | { ok: false; why: string; output?: string }) =>
      skillRunEnds.put(
        ended.ok
          ? { skill: skill.name, ok: true, line: doneLine(skill.name, ended.changed, kind), ...about }
          : { skill: skill.name, ok: false, line: `${skill.name} ${ended.why}.`, task: failedTask(skill.name, ended.why, ended.output, kind), ...about },
      );
    void captureConsole(() =>
      withConfigModule(configModule, () =>
        runSkill({
          skillDir: skill.dir,
          signal: controller.signal,
          cwd: where,
          runDir: skillRunDir(where, skill.name),
          report: quiet,
          context,
          ...(model !== undefined ? { model } : {}),
          // Nobody is asked: a gate that cannot be satisfied stands.
          escalate: async () => false,
        }),
      ),
    )
      .then(({ result }) => {
        // Its own: the chat went on meanwhile, and what it wrote is not the run's.
        const changed = ownChanges(changedFiles(filesBefore, plainEditableFiles(where, filesBefore.keys())), kind);
        if (!result.ok) end({ ok: false, why: "stopped at a review gate, with no approved artifact", output: result.output });
        else if (writes && changed.length === 0) end({ ok: false, why: "ended having changed no file in the project", output: result.output });
        else end({ ok: true, changed });
      })
      .catch((error: unknown) => {
        // Stopped as turri quits: nobody is left to tell.
        if (error instanceof JobStoppedError) return;
        end({ ok: false, why: `failed: ${error instanceof Error ? error.message : String(error)}` });
      })
      .finally(() => {
        backgroundSkillRuns.delete(key);
        backgroundSkillFor.delete(key);
        // The next module's run, waiting its turn, starts before this one's hold is let go.
        backgroundSkillQueue.get(key)?.shift()?.start();
        written();
      });
    return {
      text: startedText(skill.name, {
        ...(model !== undefined ? { model } : {}),
        ...(shown !== undefined ? { plainFile: shown } : {}),
        ...(kind !== undefined ? { kind } : {}),
      }),
      details: { background: true, ...about },
    };
  };

  return startInBackground;
}

/** Hold the modules that need this script, both while the run waits and while it writes. */
function holdScript(cwd: string, kind: ScriptKind | undefined, plainFile: string | undefined, configModule: string | undefined) {
  if (kind === undefined) return () => {};
  const project = plainFile !== undefined ? projectDirOf(plainFile) : cwd;
  return writingScript({ project, kind, ...(configModule !== undefined ? { configModule } : {}) });
}

function queueModule(
  { key, name, kind, shown }: { key: string; name: string; kind: ScriptKind | undefined; shown: string | undefined },
  cwd: string,
  plainFile: string | undefined,
  skillRunEnds: ReturnType<typeof skillRunDelivery>,
  restart: () => void,
): BackgroundStart {
  const waiting = backgroundSkillQueue.get(key) ?? [];
  const runningFor = backgroundSkillFor.get(key);
  // Another module's run waits its turn - its testing script counted as being written from now, so the modules that
  // need it wait for it rather than start with another's. The same module's, or one for none, is the run under way.
  if (plainFile === undefined || runningFor === undefined || runningFor === plainFile || waiting.some((run) => run.plainFile === plainFile)) {
    return {
      text: `${name} is running in the background already; what it does comes back to this chat when it ends. Nothing new was started.`,
      details: { background: true, started: false },
    };
  }
  const held = holdScript(cwd, kind, plainFile, configModuleFor(plainFile));
  waiting.push({
    plainFile,
    // Started before the hold is let go: the module is never seen with no script being written in between.
    start: () => {
      try {
        restart();
      } catch (error) {
        const why = `did not start: ${error instanceof Error ? error.message : String(error)}`;
        skillRunEnds.put({
          skill: name,
          ok: false,
          line: `${name} ${why}.`,
          task: failedTask(name, why, undefined, kind),
          ...runDetails(kind, shown),
        });
      } finally {
        held();
      }
    },
    drop: held,
  });
  backgroundSkillQueue.set(key, waiting);
  return {
    text: `${name} is running in the background for ${slashed(relative(cwd, runningFor)) || basename(runningFor)}; the run for ${shown} starts once it ends, and what it does comes back to this chat then.${kind !== undefined ? ` Until it has written its ${kind === "unit" ? "unit testing script" : "conformance testing script"}, the modules that need it wait for it.` : ""} Do not start it again.`,
    details: { background: true, ...runDetails(kind, shown) },
  };
}
