import { pulseShell } from "../agent/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import type { AgentProfile } from "./contract.ts";

export const minimal: AgentProfile = {
  name: "minimal",
  handover: { onlyTools: ["submit_work"] },
  mutationCheck: false,
  workingNotes: false,
  readOutput: false,
  instructions: (task) => task,
  equip({ cwd, write, resourceFolder }) {
    const bash = pulseShell(cwd, write, resourceFolder);
    const system = formatPrompt("regenerate/minimal/pulse-shell", { cwd, folders: write.map((dir) => `\`${dir}\``).join(" and "), resourceFolder });
    return {
      tools({ checks, gap, conflict, submit }) {
        const customTools = [bash, ...checks, gap, ...(conflict ? [conflict] : []), submit];
        return { system, customTools, tools: customTools.map((tool) => tool.name) };
      },
    };
  },
  coding({ module, empty, fromBase, future, memento, byCase, cases, base, buildInto, writesTests }) {
    return formatPrompt("regenerate/minimal/coding-agent", {
      agentTesting: this.agentTesting === true,
      module,
      empty,
      fromBase,
      future,
      memento,
      byCase,
      cases,
      base,
      buildInto,
      writesTests,
    });
  },
  conformance({ module, codeDir, memento, forChange, byCase, cases, functionality, fileLabel, conformanceLabel, acceptanceLabel, base, buildInto }) {
    return formatPrompt("regenerate/minimal/conformance-agent", {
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
  draft: () => formatPrompt("regenerate/minimal/testing-draft"),
  loopWarning: (stop) => formatPrompt("regenerate/minimal/test-scripts-going-round", { stop }),
  timeout: ({ what, command, limit, output }) => formatPrompt("regenerate/minimal/test-scripts-timed-out", { what, command, limit, output }),
  failure: ({ what, command, exitCode, staticOnly, output, missing }) =>
    formatPrompt("regenerate/minimal/test-scripts-failure", { what, command, exitCode, staticOnly, output, missing }),
};
