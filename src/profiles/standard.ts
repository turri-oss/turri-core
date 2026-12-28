import { confinedTools, createServiceTools, createWebTools, WEB_TOOLS } from "../agent/index.ts";
import { STATIC_CHECKS_FAILED } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import type { AgentProfile } from "./contract.ts";

export const standard: AgentProfile = {
  name: "standard",
  mutationCheck: true,
  workingNotes: true,
  readOutput: true,
  instructions: (_task, enrich) => enrich(),
  equip({ cwd, buildDir, write, resourceFolder, coding }) {
    const fence = confinedTools({ workdir: cwd, read: [...write, resourceFolder], write, reportsEnvironment: !this.agentTesting });
    const dirs = [buildDir, cwd];
    const services = createServiceTools(coding ? { dir: buildDir } : { dir: buildDir, read: dirs, write: dirs });
    return {
      dispose: () => services.stopAll(),
      tools({ checks, notes, gap, submit, conflict, workspace, copy, checkEnvironment }) {
        const conflicts = conflict ? [conflict] : [];
        // pi sees both registration and enabled-tool order.
        return {
          customTools: [
            notes,
            gap,
            submit,
            ...createWebTools(),
            ...(!coding ? fence.tools : []),
            ...checks,
            ...services.tools,
            ...(coding ? fence.tools : []),
            ...conflicts,
            copy(),
          ],
          tools: [
            ...fence.names,
            ...checks.map((tool) => tool.name),
            ...services.names,
            "update_notes",
            "report_memento_gap",
            ...conflicts.map((tool) => tool.name),
            "submit_work",
            "copy_resource",
            ...WEB_TOOLS,
          ],
          system: [fence.note, workspace()].filter(Boolean).join("\n\n"),
          checkEnvironment,
        };
      },
    };
  },
  coding({ module, empty, fromBase, inPlace, implemented, future, scenarios, memento, byCase, cases, base, buildInto, codebaseMap, writesTests }) {
    return formatPrompt("regenerate/coding-agent", {
      testReqs: false,
      context: future || scenarios,
      module,
      empty,
      fromBase,
      inPlace,
      implemented,
      future,
      scenarios,
      memento,
      byCase,
      cases,
      base,
      buildInto,
      codebaseMap,
      writesTests,
    });
  },
  conformance({ module, codeDir, memento, forChange, byCase, cases, functionality, fileLabel, conformanceLabel, acceptanceLabel, base, buildInto }) {
    return formatPrompt("regenerate/conformance-agent", {
      agentTesting: this.agentTesting === true,
      testReqs: true,
      context: false,
      module,
      codeDir,
      memento,
      forChange,
      byCase,
      cases,
      functionality,
      fileLabel,
      conformanceLabel,
      acceptanceLabel,
      base,
      buildInto,
    });
  },
  draft: () => formatPrompt("regenerate/testing-draft"),
  loopWarning: (stop) => formatPrompt("regenerate/test-scripts-going-round", { stop }),
  timeout: ({ what, command, limit, output }) => formatPrompt("regenerate/test-scripts-timed-out", { what, command, limit, output }),
  failure({ what, command, exitCode, staticOnly, output, missing, needs }) {
    const unit = what === "unit testing";
    return formatPrompt("regenerate/test-scripts-failure", {
      what,
      command,
      exitCode,
      staticOnly,
      staticChecksFailed: String(STATIC_CHECKS_FAILED),
      output,
      missing,
      needs,
      unitTests: unit,
      fixesCode: unit,
      fixesTests: false,
      runTool: unit ? "run_unit_tests" : "run_conformance_tests",
    });
  },
};
