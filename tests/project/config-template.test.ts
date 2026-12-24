import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { formatQuickStartConfig } from "../../src/project/config-template.ts";

describe("the quick start config", () => {
  const harness = "chat/assistant";
  const coding = "code/worker";
  const strong = "judge/expert";

  it("aligns the model comments beyond a long coding model without folding the comment into its name", () => {
    const long = `code/${"worker".repeat(12)}`;
    const text = formatQuickStartConfig({ harness, coding: long, strong });
    const lines = text.split("\n");
    expect(lines[2]).toBe(`coding-model: ${long}:low  # it writes the code`);
    expect(lines[1]!.indexOf("#")).toBe(lines[2]!.indexOf("#"));
    expect(load(text)).toMatchObject({ "harness-model": `${harness}:medium`, "coding-model": `${long}:low` });
  });

  it("keeps role overrides optional and assigns each example to the right provider when uncommented", () => {
    const text = formatQuickStartConfig({ harness, coding, strong });
    expect(load(text)).not.toHaveProperty("models");
    expect(load(text)).not.toHaveProperty("judge-model");
    expect(load(text)).not.toHaveProperty("experimental");
    const enabled = text.replace(/^# (?=experimental:|judge-model:|models:|  [a-z-]+:)/gm, "");
    expect(load(enabled)).toMatchObject({
      experimental: { "minimal-harness": false, "minimal-chat": false },
      "judge-model": `${strong}:high`,
      models: {
        default: coding,
        chat: harness,
        sentinel: harness,
        planner: { model: harness },
        diagnosis: { model: harness },
        launch: { model: coding },
        coding: { model: coding, "turn-limit": 180 },
        conformance: { model: coding },
        "test-reviewer": { model: strong },
        arbiter: { model: strong },
        debugger: { model: strong },
      },
    });
  });
});
