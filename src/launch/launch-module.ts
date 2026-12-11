import { resolve } from "node:path";
import { applyBedrockRegion } from "../models/index.ts";
import { configForSpec, modelSpec, projectModels } from "../project/index.ts";
import { runLaunchAgent } from "./launch-agent.ts";
import { createLaunchTrack, type Launch } from "./launch-track.ts";
import { projectDirOf } from "../project/index.ts";
import { refuseTestPlainFile } from "../project/index.ts";

/**
 * Launch a module's code on its own, outside any session: the launch agent, on the codebase's coding model unless one is
 * named, follows the project's guidance - its words as they stream to `onOutput`. Resolves when the launch ends.
 */
export async function launchModule(plainFile: string, options: { cwd?: string; inModule?: string; guidance?: string; model?: string; onOutput?: (text: string) => void } = {}): Promise<Launch> {
  const cwd = options.cwd ?? process.cwd();
  const file = resolve(cwd, plainFile);
  refuseTestPlainFile(file);
  const model = options.model ?? modelSpec(projectModels(configForSpec(file)).coding);
  // The AWS region its Bedrock model needs, set as a session sets it as it opens: this launch has none open.
  applyBedrockRegion(projectDirOf(file), model !== undefined ? { also: [model] } : {});
  const track = createLaunchTrack({ cwd, run: (launch, code, signal, freed) => runLaunchAgent({ cwd, launch, code, signal, freed, model, ...(options.onOutput !== undefined ? { onDelta: options.onOutput } : {}) }) });
  const { launch } = track.request({ plainFile: file, ...(options.inModule !== undefined ? { inModule: options.inModule } : {}), ...(options.guidance !== undefined ? { guidance: options.guidance } : {}), cause: {} });
  return track.done(launch.id);
}
