import { ask, confinedTools, createExecutor, createServiceTools, createWebTools, WEB_TOOLS, type TurnOptions } from "../agent/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { notesForSession } from "./notes.ts";
import { createWorkLedger } from "./submit-work.ts";
import { checkFailurePrompts, createLoopWatch } from "./test-scripts.ts";
import { CODER_COMPACTION, CONFORMANCE_COMPACTION } from "./compaction.ts";

type ExecutorOptions = Parameters<typeof createExecutor>[0];
type Tool = ExecutorOptions["customTools"][number];
type Workspace = { buildDir: string; resourceFolder: string; label: string } & ({ role: "coding" } | { role: "conformance"; testsDir: string });
interface AgentTask {
  task: string;
  model?: string;
  images: ExecutorOptions["images"];
  checkEnvironment: NonNullable<ExecutorOptions["checkEnvironment"]>;
  workspace: string;
  checks: Tool[];
  copy: Tool;
  conflict?: Tool;
  onDelta?: (delta: string) => void;
}

/** Own one pulse's tools, executor and services. Its caller still decides when the work passes and lands. */
export class PulseAgentSession {
  readonly notes;
  readonly loop;
  readonly work = createWorkLedger();
  readonly #fence;
  readonly #services;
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
    this.#fence = confinedTools({ workdir: this.#cwd, read: [...write, resourceFolder], write, reportsEnvironment: true });
    this.notes = notesForSession(this.#cwd, label);
    const dirs = space.role === "coding" ? [buildDir] : [buildDir, space.testsDir];
    this.loop = createLoopWatch(...dirs);
    this.#services = createServiceTools(space.role === "coding" ? { dir: buildDir } : { dir: buildDir, read: dirs, write: dirs });
  }

  async open(input: AgentTask) {
    const cwd = this.#cwd;
    const coding = this.#role === "coding";
    checkFailurePrompts();
    const fence = this.#fence;
    const services = this.#services;
    const conflict = input.conflict ? [input.conflict] : [];
    // Registration and enabled-tool order are both visible to pi. Preserve each role's order.
    this.#onDelta = input.onDelta;
    this.#executor = await createExecutor({
      cwd,
      role: this.#role,
      model: input.model,
      label: `${this.#label}${coding ? " coding" : ""} agent`,
      task: input.task,
      customTools: [
        this.notes.tool,
        this.notes.gapTool,
        this.work.tool,
        ...createWebTools(),
        ...(!coding ? fence.tools : []),
        ...input.checks,
        ...services.tools,
        ...(coding ? fence.tools : []),
        ...conflict,
        input.copy,
      ],
      tools: [
        ...fence.names,
        ...input.checks.map((tool) => tool.name),
        ...services.names,
        "update_notes",
        "report_memento_gap",
        ...conflict.map((tool) => tool.name),
        "submit_work",
        "copy_resource",
        ...WEB_TOOLS,
      ],
      system: [fence.note, input.workspace, projectAgentsBlock(projectAgentsFiles(cwd), { code: true })].filter(Boolean).join("\n\n"),
      compaction: { instructions: coding ? CODER_COMPACTION : CONFORMANCE_COMPACTION },
      images: input.images,
      checkEnvironment: input.checkEnvironment,
    });
    return this.#executor;
  }

  readonly askAgent = async (text: string, turn?: TurnOptions) => {
    if (!this.#executor) throw new Error("The pulse agent is not open.");
    this.#response = await ask(this.#executor, text, this.#onDelta, turn);
    return this.#response;
  };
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
        await this.#services.stopAll();
      }
    }
  }
}
