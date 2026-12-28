import { ask, createExecutor, type TurnOptions } from "../agent/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { agentProfile, type Tool } from "../profiles/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { notesForSession, passedOutcome, NOTES_TURN } from "./notes.ts";
import { createWorkLedger } from "./submit-work.ts";
import { checkFailurePrompts, createLoopWatch } from "./test-scripts.ts";
import { CODER_COMPACTION, CONFORMANCE_COMPACTION } from "./compaction.ts";

type ExecutorOptions = Parameters<typeof createExecutor>[0];
type Workspace = { buildDir: string; resourceFolder: string; label: string } & ({ role: "coding" } | { role: "conformance"; testsDir: string });
interface AgentTask {
  task: string;
  model?: string;
  images: ExecutorOptions["images"];
  checkEnvironment: ExecutorOptions["checkEnvironment"];
  workspace: () => string;
  checks: Tool[];
  copy: () => Tool;
  conflict?: Tool;
  onDelta?: (delta: string) => void;
}

/** Own one pulse's tools, executor and services. Its caller still decides when the work passes and lands. */
export class PulseAgentSession {
  readonly notes;
  readonly loop;
  readonly work = createWorkLedger(agentProfile().agentTesting);
  #beforeTurn = 0;
  testingReport() {
    return this.work.count() > this.#beforeTurn ? this.work.last()?.testing : undefined;
  }
  readonly #equipment;
  readonly #cwd: string;
  readonly #role: Workspace["role"];
  readonly #label: string;
  #executor?: Awaited<ReturnType<typeof createExecutor>>;
  #onDelta?: AgentTask["onDelta"];
  #response = "";

  constructor(space: Workspace) {
    const { buildDir, role, resourceFolder, label } = space;
    this.#role = role;
    this.#cwd = space.role === "coding" ? buildDir : space.testsDir;
    this.#label = label;
    // Only conformance may edit both folders. The linked resources are always read-only.
    const write = space.role === "coding" ? [buildDir] : [space.testsDir, buildDir];
    this.#equipment = agentProfile().equip({ cwd: this.#cwd, buildDir, write, resourceFolder, coding: role === "coding" });
    this.notes = notesForSession(this.#cwd, label);
    const dirs = space.role === "coding" ? [buildDir] : [buildDir, space.testsDir];
    this.loop = createLoopWatch(...dirs);
  }

  async open(input: AgentTask) {
    const cwd = this.#cwd;
    const coding = this.#role === "coding";
    if (!agentProfile().agentTesting) checkFailurePrompts();
    const equipment = this.#equipment.tools({ ...input, notes: this.notes.tool, gap: this.notes.gapTool, submit: this.work.tool });
    this.#onDelta = input.onDelta;
    this.#executor = await createExecutor({
      cwd,
      role: this.#role,
      model: input.model,
      label: `${this.#label}${coding ? " coding" : ""} agent`,
      task: input.task,
      ...equipment,
      system: [equipment.system, projectAgentsBlock(projectAgentsFiles(cwd), { code: true })].filter(Boolean).join("\n\n"),
      compaction: { instructions: coding ? CODER_COMPACTION : CONFORMANCE_COMPACTION },
      images: input.images,
    });
    return this.#executor;
  }

  readonly askAgent = async (text: string, turn?: TurnOptions) => {
    if (!this.#executor) throw new Error("The pulse agent is not open.");
    this.#beforeTurn = this.work.count();
    this.#response = await ask(this.#executor, text, this.#onDelta, turn);
    return this.#response;
  };
  /** Once verified, a notes turn may only write notes. Direct changes never count. */
  async finishNotes(stage: (text: string) => void) {
    if (!agentProfile().workingNotes) {
      this.notes.undoDirectWrites();
      return;
    }
    stage("checking the working notes were left");
    const outcome = agentProfile().agentTesting
      ? formatPrompt("regenerate/agent-testing-passed")
      : passedOutcome(this.#role === "coding" ? "unit testing script" : "conformance testing script");
    const executor = this.#executor;
    if (!executor) throw new Error("The pulse agent is not open.");
    const send = (next: string) => (this.#role === "coding" ? ask(executor, next, this.#onDelta, NOTES_TURN) : this.askAgent(next, NOTES_TURN));
    await this.notes.ensureWritten(send, outcome);
  }
  response() {
    return this.#response;
  }
  async dispose(reviewer?: { dispose(): void }) {
    try {
      this.#executor?.dispose();
    } finally {
      this.#executor = undefined;
      try {
        reviewer?.dispose();
      } finally {
        await this.#equipment.dispose?.();
      }
    }
  }
}
