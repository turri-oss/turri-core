import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as contextIndex from "../../src/context/index.ts";
import { pulseEnded, pulseWrote, withActivity, type ActivitySink } from "../../src/context/index.ts";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-context-pulse-"));
  tempDirs.push(dir);
  return dir;
}

function makeMinimalSink(jobId: string): ActivitySink {
  return {
    stage() {},
    activity() {},
    now() {},
    usage() {},
    transcript() {},
    job: { id: jobId, kind: "pulse", summary: "test" },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("clean-pulse-files", () => {
  it("cleans tracked files, current module scratch copies, and other lanes' dependencies when debug is off", async () => {
    const project = makeTempProject();
    writeFileSync(join(project, "config.turri.yaml"), "debug: false\n", "utf8");

    const modulesDir = join(project, "plain_modules");
    const baseLane = join(modulesDir, "base");
    const tipLane = join(modulesDir, "tip");
    const noCodeLane = join(modulesDir, "empty");

    mkdirSync(join(baseLane, "code", "node_modules"), { recursive: true });
    mkdirSync(join(baseLane, "code", ".venv"), { recursive: true });
    mkdirSync(join(baseLane, "code", "venv"), { recursive: true });
    mkdirSync(join(tipLane, "code", "node_modules"), { recursive: true });
    mkdirSync(noCodeLane, { recursive: true });

    const tipTmp = join(modulesDir, ".turri", "tmp", "tip");
    const tipMemento = join(modulesDir, ".turri", "memento", "tip");
    mkdirSync(tipTmp, { recursive: true });
    mkdirSync(tipMemento, { recursive: true });

    const jobLog = join(project, "job-j.log");
    const otherLog = join(project, "job-other.log");
    const unassignedLog = join(project, "unassigned.log");
    writeFileSync(jobLog, "j", "utf8");
    writeFileSync(otherLog, "other", "utf8");
    writeFileSync(unassignedLog, "none", "utf8");

    // Unassigned write outside a job is ignored.
    pulseWrote(unassignedLog);
    // Implicit current job id.
    await withActivity(makeMinimalSink("J"), async () => {
      pulseWrote(jobLog);
    });
    // Explicit other job id.
    pulseWrote(otherLog, "OTHER");

    const kept = pulseEnded({
      job: "J",
      project,
      module: "tip",
      lanes: [baseLane, tipLane, noCodeLane],
    });

    expect(kept).toBe(false);
    expect(existsSync(jobLog)).toBe(false);
    expect(existsSync(otherLog)).toBe(true);
    expect(existsSync(unassignedLog)).toBe(true);
    expect(existsSync(tipTmp)).toBe(false);
    expect(existsSync(tipMemento)).toBe(false);
    expect(existsSync(join(baseLane, "code", "node_modules"))).toBe(false);
    expect(existsSync(join(baseLane, "code", ".venv"))).toBe(false);
    expect(existsSync(join(baseLane, "code", "venv"))).toBe(false);
    expect(existsSync(join(tipLane, "code", "node_modules"))).toBe(true);

    // Clean up remaining tracked job so state stays tidy.
    pulseEnded({ job: "OTHER", project, lanes: [] });
    expect(existsSync(otherLog)).toBe(false);
  });

  it("keeps all files in debug mode while still forgetting the job's tracked paths", () => {
    const project = makeTempProject();
    writeFileSync(join(project, "config.turri.yaml"), "debug: true\n", "utf8");

    const logFile = join(project, "debug-job.log");
    writeFileSync(logFile, "keep me", "utf8");
    pulseWrote(logFile, "DBG");

    expect(pulseEnded({ job: "DBG", project, lanes: [] })).toBe(true);
    expect(existsSync(logFile)).toBe(true);

    // Even if debug is turned off later, the job's tracked paths were already forgotten.
    writeFileSync(join(project, "config.turri.yaml"), "debug: false\n", "utf8");
    expect(pulseEnded({ job: "DBG", project, lanes: [] })).toBe(false);
    expect(existsSync(logFile)).toBe(true);
  });

  it("exposes the exact declared runtime exports at src/context/index.ts", () => {
    expect(Object.keys(contextIndex).sort()).toEqual(
      [
        "JobStoppedError",
        "addAgentReport",
        "clearOfStop",
        "clientIdentity",
        "currentChat",
        "currentJob",
        "currentPlace",
        "currentStopSignal",
        "describeAgents",
        "describeToolCall",
        "describeToolResult",
        "describeTurnIncident",
        "describeUsage",
        "inChat",
        "maskSecrets",
        "maskToolResults",
        "maskingStream",
        "onModelEvent",
        "pulseEnded",
        "pulseWrote",
        "registerSecrets",
        "reportActivity",
        "reportAgent",
        "reportLogNote",
        "reportModelEvent",
        "reportNote",
        "reportNow",
        "reportSpec",
        "reportSpecConflict",
        "reportStage",
        "reportTranscript",
        "reportUsage",
        "setClient",
        "unitOf",
        "withActivity",
        "withPlace",
        "withStopSignal",
      ].sort(),
    );
  });
});
