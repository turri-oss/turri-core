import { ask, BEGIN, confinedTools, createDeleteTool, createExecutor, stopTurn } from "../agent/index.ts";
import { byFileText, type CodeMap } from "../codebase/index.ts";
import { reportStage, unitOf } from "../context/index.ts";
import { modelOnly, formatModelChoice } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";

/**
 * The take-out: the first half of building a `build-into:` folder's functional specs again from scratch
 * (docs/regenerating.md). One agent, pointed at the code map - the files and what each pulse added there - removes the
 * functional specs' code and nothing else, so the build that follows writes it anew rather than finding it done.
 *
 * It is quick by design: it reads, edits and deletes files, with no shell - nothing installed, built or tested - thinks
 * little, and has `TAKE_OUT_MS` at most. It is never judged on its own: it lands with the build after it, in the same
 * unit of work, or neither does.
 */

/** How long the take-out may take: its turn is ended there, and the build goes on from what it left. */
export const TAKE_OUT_MS = 30_000;

export interface TakeOutResult {
  /** What the agent said it took out. */
  response: string;
  /** Its time ran out before it was done. */
  timedOut: boolean;
}

/** The take-out agent's task: the functional specs, and the code map of them file by file. */
export function takeOutTask(input: { folder: string; specs: string[]; map: CodeMap }): string {
  const map = byFileText(input.map, input.specs);
  return formatPrompt("regenerate/take-out", {
    folder: input.folder,
    specs: input.specs.map((spec) => `- ${spec}`).join("\n"),
    map: map !== "" ? map : "(the code map names no file for them)",
  });
}

export async function takeOut(input: {
  buildDir: string;
  moduleName: string;
  specs: string[];
  map: CodeMap;
  model?: string;
  onDelta?: (delta: string) => void;
}): Promise<TakeOutResult> {
  reportStage(
    `${unitOf(input.moduleName)}: taking out the code of ${input.specs.length} functional spec${input.specs.length === 1 ? "" : "s"}, to build ${input.specs.length === 1 ? "it" : "them"} again from scratch`,
  );
  const fence = confinedTools({ workdir: input.buildDir, read: [input.buildDir], write: [input.buildDir], noBash: true });
  const remove = createDeleteTool(input.buildDir, [input.buildDir]);
  // Its own model's - the job's - thinking low, whatever the coding role is set to: it only decides what to delete.
  const model = formatModelChoice({ ...modelOnly(input.model), thinking: "low" });
  const executor = await createExecutor({
    cwd: input.buildDir,
    customTools: [...fence.tools, remove],
    tools: [...fence.names, remove.name],
    ...(model !== undefined ? { model } : {}),
    label: `${input.moduleName} take-out agent`,
    system: fence.note,
    task: takeOutTask({ folder: input.buildDir, specs: input.specs, map: input.map }),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stopTurn(executor, `the take-out's ${TAKE_OUT_MS / 1000} seconds are up`);
  }, TAKE_OUT_MS);
  try {
    const response = await ask(executor, BEGIN, input.onDelta);
    return { response, timedOut };
  } finally {
    clearTimeout(timer);
    executor.dispose();
  }
}
