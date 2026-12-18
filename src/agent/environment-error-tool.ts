import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { reportActivity } from "../context/index.ts";
import {
  ENVIRONMENT_ERROR_TOOL,
  type EnvironmentReport,
  type EnvironmentScriptRun,
  type ReportVerdict,
} from "../sandbox/index.ts";

/**
 * `report_environment_error`: an agent that finds the machine lacking what the work needs says so, and its turn ends.
 * `record` is told what it reported; whoever asked the turn stops the pulse with it. With `check`, the report is checked
 * first: one that does not stand is not recorded, and the agent is told why and goes on.
 */
export function environmentErrorTool(record: (report: EnvironmentReport) => void, check?: (report: EnvironmentReport) => Promise<ReportVerdict>): ToolDefinition {
  return defineTool({
    name: ENVIRONMENT_ERROR_TOOL,
    label: "Report an environment error",
    description:
      "Say that this machine lacks something the work needs - a toolchain, a system library, a driver, a service, a " +
      "credential - which you cannot and may not install or make up. It ends your turn: the pulse stops, and the person " +
      "is told exactly what you write here - unless the harness's own run of the testing script, outside your sandbox, " +
      "shows the machine has it: then you are told so, and go on. Use it only for what is missing from the machine, never " +
      "for a problem in the code or the tests.",
    promptSnippet: `${ENVIRONMENT_ERROR_TOOL}: the machine lacks something the work needs - ends your turn`,
    executionMode: "sequential",
    parameters: Type.Object({
      missing: Type.String({ description: "What is missing - e.g. `JDK 21`, `the CUDA toolkit (nvcc)`, `the D365_CLIENT_SECRET credential`" }),
      needed_by: Type.String({ description: "What needs it - the build, a test, a library - e.g. `mvn test`, `torch's GPU build`" }),
      shown_by: Type.Optional(Type.String({ description: "The command that showed it, and what it said" })),
    }),
    async execute(_id, params) {
      const { missing, needed_by: neededBy, shown_by: shownBy } = params as { missing: string; needed_by: string; shown_by?: string };
      const report = { missing, neededBy, ...(shownBy !== undefined ? { shownBy } : {}) };
      let scriptRun: EnvironmentScriptRun | undefined;
      if (check !== undefined) {
        reportActivity(`  the agent reports the environment lacks ${missing} - checking it with the harness's own run of the testing script`);
        const verdict = await check(report);
        if (!verdict.stands) {
          reportActivity("  it does not stand: the agent goes on");
          return { content: [{ type: "text" as const, text: verdict.reply }], details: {} };
        }
        scriptRun = verdict.scriptRun;
      }
      record({ ...report, ...(scriptRun !== undefined ? { scriptRun } : {}) });
      return { content: [{ type: "text" as const, text: "Recorded. Your turn ends here; the person is told." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
}
