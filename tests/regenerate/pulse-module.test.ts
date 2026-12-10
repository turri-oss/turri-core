import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJobRegistry, pulseModule, pulseName, type Job } from "../../src/regenerate/jobs.ts";
import { createWorkLoop } from "../../src/regenerate/loop.ts";
import { createSpecMapSource } from "../../src/regenerate/spec-map.ts";
import { writeTestScripts } from "../test-scripts.ts";

function stubJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "j1",
    kind: "regenerate",
    summary: "multiplayer.plain fixed-tick-clock",
    module: "multiplayer",
    pulse: 2,
    status: "running",
    sequence: 1,
    queuedAt: 0,
    startedAt: 0,
    waitingOn: [],
    tail: "",
    activity: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    agents: [],
    transcript: [],
    ...overrides,
  };
}

describe("a pulse's module name in a requires chain", () => {
  it("names a pulse after the module whose functional specs it regenerates, not the tip codebase module", () => {
    const enginePulse = stubJob({
      module: "multiplayer",
      pulse: 2,
      cases: {
        add: [{ module: "sp-engine", funcId: "fixed-tick-clock" }],
        patch: [],
        again: [],
        delete: [],
      },
    });
    expect(pulseModule(enginePulse)).toBe("sp-engine");
    expect(pulseName(enginePulse)).toBe("sp-engine · regenerate pulse 2");

    const mechanicalEnginePulse = stubJob({
      module: "multiplayer",
      pulse: 3,
      cases: { add: [], patch: [], again: [], delete: [] },
      diff: "--- a/template/web.plain\n+++ b/template/web.plain\n@@ -1 +1,2 @@\n+- Vite.\n--- a/sp-engine.plain\n+++ b/sp-engine.plain\n@@ -1 +1,2 @@\n+- Pure TS.\n",
    });
    expect(pulseModule(mechanicalEnginePulse)).toBe("sp-engine");
    expect(pulseName(mechanicalEnginePulse)).toBe("sp-engine · regenerate pulse 3");

    const tipPulse = stubJob({
      module: "multiplayer",
      pulse: 14,
      cases: {
        add: [{ module: "multiplayer", funcId: "room-broadcast" }],
        patch: [],
        again: [],
        delete: [],
      },
    });
    expect(pulseName(tipPulse)).toBe("multiplayer · regenerate pulse 14");
  });

  it("shows each queued planned pulse in a build-into chain under the module it builds, with its pulse number", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "turri-pulse-module-")));
    const plainDir = join(root, "plain");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(plainDir, { recursive: true });
    writeFileSync(join(root, "src", "index.ts"), "export const ok = true;\n");
    writeFileSync(join(plainDir, "config.turri.yaml"), "build-into: ..\nconformance-tests: false\nmax-specs-per-pulse: 1\n");
    writeTestScripts(plainDir);

    writeFileSync(
      join(plainDir, "sp-engine.plain"),
      "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# seeded-randomness\nGenerate deterministic random numbers.\n\n# fixed-tick-clock\nAccumulate elapsed time into 60 Hz ticks.\n",
    );
    writeFileSync(
      join(plainDir, "sp-ui.plain"),
      "---\nrequires:\n  - sp-engine\n---\n\n***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# slope-canvas\nRender the slope onto a 2D canvas.\n",
    );
    writeFileSync(
      join(plainDir, "multiplayer.plain"),
      "---\nrequires:\n  - sp-ui\n---\n\n***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# room-sync\nBroadcast skier state to room peers.\n",
    );

    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    try {
      const registry = createJobRegistry();
      const loop = createWorkLoop({
        registry,
        cwd: plainDir,
        planner: { group: async () => undefined, place: async () => undefined },
        run: async () => {
          await firstGate;
          return {
            moduleName: "multiplayer",
            buildDir: root,
            diff: "",
            response: "done",
            runs: [],
            attempts: 1,
            testRemovals: [],
            files: { added: [], changed: [], removed: [] },
            passed: true,
            stoppedAt: null,
          };
        },
      });

      await loop.bringUp(join(plainDir, "multiplayer.plain"));
      const [running] = registry.list();
      expect(pulseName(running!)).toBe("sp-engine · regenerate pulse 1");

      const queuedNames = loop.planned().map(pulseName);
      expect(queuedNames).toEqual([
        "sp-engine · regenerate pulse 2",
        "sp-ui · regenerate pulse 3",
        "multiplayer · regenerate pulse 4",
      ]);

      releaseFirst?.();
      loop.halt("multiplayer");
    } finally {
      releaseFirst?.();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("packs each module into one whole pulse and skips planner model calls when pulse-mode is module", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "turri-pulse-mode-")));
    const plainDir = join(root, "plain");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(plainDir, { recursive: true });
    writeFileSync(join(root, "src", "index.ts"), "export const ok = true;\n");
    writeFileSync(
      join(plainDir, "config.turri.yaml"),
      "build-into: ..\nconformance-tests: false\npulse-mode: module\nmax-specs-per-pulse: 1\nmax-lines-per-pulse: 10\n",
    );
    writeTestScripts(plainDir);

    writeFileSync(
      join(plainDir, "sp-engine.plain"),
      [
        "***definitions***",
        "",
        "- :SeededRng: generates deterministic sequences.",
        "",
        "- :FixedTickClock: accumulates elapsed time into 60 Hz ticks.",
        "",
        "***implementation reqs***",
        "",
        "- :Implementation: is Python.",
        "",
        "***functional specs***",
        "",
        "# seeded-randomness",
        ":SeededRng: generates deterministic random numbers.",
        "",
        "# fixed-tick-clock",
        ":FixedTickClock: accumulates elapsed milliseconds.",
        "",
        "# slope-chunks",
        "Generate deterministic obstacle chunks ahead of the skier.",
        "",
        "# run-simulation",
        "Advance steering, jumps, crashes and score each tick.",
        "",
        "# game-session",
        "Coordinate profile, clock and active downhill run.",
        "",
      ].join("\n"),
    );
      writeFileSync(
        join(plainDir, "sp-ui.plain"),
        [
          "---",
          "requires:",
          "  - sp-engine",
          "---",
          "",
          "***definitions***",
          "",
          "- :SlopeCanvasSurface: renders the slope viewport.",
          "",
          "***implementation reqs***",
          "",
          "- :SlopeCanvasSurface: resides under src/sp_ui/.",
          "",
          "***functional specs***",
          "",
          "# slope-canvas",
          ":SlopeCanvasSurface: renders the slope onto a 2D canvas.",
          "",
          "# keyboard-and-touch",
          "Steer and jump from keyboard and half-screen touch controls.",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(plainDir, "multiplayer.plain"),
        [
          "---",
          "requires:",
          "  - sp-ui",
          "---",
          "",
          "***definitions***",
          "",
          "- :MultiplayerEngineApi: coordinates multiplayer rooms.",
          "",
          "***implementation reqs***",
          "",
          "- :MultiplayerEngineApi: resides under src/mp_engine/.",
          "",
          "***functional specs***",
          "",
          "# room-sync",
          ":MultiplayerEngineApi: broadcasts skier state to room peers.",
          "",
          "# remote-interpolation",
          "Smooth remote skiers between 15 Hz snapshots.",
          "",
        ].join("\n"),
      );

    let plannerCalls = 0;
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    try {
      const registry = createJobRegistry();
      const loop = createWorkLoop({
        registry,
        cwd: plainDir,
        planner: {
          group: async () => {
            plannerCalls += 1;
            return undefined;
          },
          place: async () => {
            plannerCalls += 1;
            return undefined;
          },
          title: async () => {
            plannerCalls += 1;
            return undefined;
          },
        },
        run: async () => {
          await firstGate;
          return {
            moduleName: "multiplayer",
            buildDir: root,
            diff: "",
            response: "done",
            runs: [],
            attempts: 1,
            testRemovals: [],
            files: { added: [], changed: [], removed: [] },
            passed: true,
            stoppedAt: null,
          };
        },
      });

      await loop.bringUp(join(plainDir, "multiplayer.plain"));
      // Zero planner calls, and 3 pulses total (1 whole pulse per module) despite 9 specs and max-specs-per-pulse: 1 / max-lines-per-pulse: 10.
      expect(plannerCalls).toBe(0);
      const [running] = registry.list();
      expect(pulseName(running!)).toBe("sp-engine · regenerate pulse 1");
      expect(running!.cases?.add.map((spec) => `${spec.module}:${spec.funcId}`)).toEqual([
        "sp-engine:seeded-randomness",
        "sp-engine:fixed-tick-clock",
        "sp-engine:slope-chunks",
        "sp-engine:run-simulation",
        "sp-engine:game-session",
      ]);
      // Pulse 1's diff contains ONLY sp-engine.plain - zero leaked reqs or definitions from sp-ui.plain or multiplayer.plain!
      expect(running!.diff).toContain("+++ b/sp-engine.plain");
      expect(running!.diff).not.toContain("sp-ui.plain");
      expect(running!.diff).not.toContain("multiplayer.plain");
      expect(running!.diff).not.toContain(":MultiplayerEngineApi:");
      expect(running!.diff).not.toContain(":SlopeCanvasSurface:");

      // On the spec map, ONLY sp-engine spins (`regenerating`); sp-ui and multiplayer stay cleanly `planned`.
      const mapPages = createSpecMapSource({
        files: () => [join(plainDir, "multiplayer.plain")],
        plan: () => loop.mapPlan(),
      }).read();
      const regeneratingModules = mapPages
        .filter((page) => page.items.some((item) => item.mark === "regenerating"))
        .map((page) => page.module);
      expect(regeneratingModules).toEqual(["sp-engine"]);

      const queued = loop.planned();
      expect(queued.map(pulseName)).toEqual([
        "sp-ui · regenerate pulse 2",
        "multiplayer · regenerate pulse 3",
      ]);
      expect(queued[0]!.cases?.add.map((spec) => `${spec.module}:${spec.funcId}`)).toEqual([
        "sp-ui:slope-canvas",
        "sp-ui:keyboard-and-touch",
      ]);
      expect(queued[1]!.cases?.add.map((spec) => `${spec.module}:${spec.funcId}`)).toEqual([
        "multiplayer:room-sync",
        "multiplayer:remote-interpolation",
      ]);

      releaseFirst?.();
      loop.halt("multiplayer");
    } finally {
      releaseFirst?.();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
