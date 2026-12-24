import { describe, expect, it } from "vitest";
import { toolchainsBlock } from "../../src/prompts/toolchains-prompt.ts";
import { languagesOnMachine } from "../../src/system/index.ts";

describe("describe-toolchains", () => {
  it("reports none ready and lists all missing languages in catalogue order when no command is available", () => {
    const text = toolchainsBlock(() => false);
    expect(text).toContain(
      "It can build none of the standard library's languages now.\n" +
        "It lacks, to build: Python (uv), TypeScript (node, npm), Go (go), Rust (cargo), Java (java) - not installed.",
    );
  });

  it("omits the missing list when all languages are ready", () => {
    const text = toolchainsBlock(() => true);
    expect(text).toContain("It can build and test now: Python (uv), TypeScript (node, npm), Go (go), Rust (cargo), Java (java).");
    expect(text).not.toContain("It lacks, to build:");
    expect(text).not.toContain("none of the standard library's languages");
  });

  it("partitions ready and missing languages in catalogue order", () => {
    const available = new Set(["uv", "node", "npm", "go"]);
    const text = toolchainsBlock((cmd) => available.has(cmd));
    expect(text).toContain("It can build and test now: Python (uv), TypeScript (node, npm), Go (go).");
    expect(text).toContain("It lacks, to build: Rust (cargo), Java (java) - not installed.");
  });

  it("uses the machine check when no predicate is supplied", () => {
    const { ready, missing } = languagesOnMachine();
    const formatList = (items: typeof ready) => items.map((item) => `${item.language} (${item.commands.join(", ")})`).join(", ");
    const text = toolchainsBlock();

    expect(text.startsWith("<toolchains on this machine>")).toBe(true);
    expect(text.endsWith("</toolchains on this machine>")).toBe(true);

    if (ready.length > 0) {
      expect(text).toContain(`It can build and test now: ${formatList(ready)}.`);
      expect(text).not.toContain("It can build none of the standard library's languages now.");
    } else {
      expect(text).toContain("It can build none of the standard library's languages now.");
      expect(text).not.toContain("It can build and test now:");
    }

    if (missing.length > 0) {
      expect(text).toContain(`It lacks, to build: ${formatList(missing)} - not installed.`);
    } else {
      expect(text).not.toContain("It lacks, to build:");
    }
  });
});
