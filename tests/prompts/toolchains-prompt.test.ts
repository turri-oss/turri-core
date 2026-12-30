import { describe, expect, it } from "vitest";
import { toolchainsBlock } from "../../src/prompts/toolchains-prompt.ts";

describe("describe-toolchains", () => {
  it("reports none ready and lists all missing languages when no command is available", () => {
    const block = toolchainsBlock(() => false);
    expect(block).toContain(
      "It can build none of the standard library's languages now.\nIt lacks, to build: Python (uv), TypeScript (node, npm), Go (go), Rust (cargo), Java (java) - not installed.",
    );
  });

  it("reports all ready and omits the missing line when every command is available", () => {
    const block = toolchainsBlock(() => true);
    expect(block).toContain("It can build and test now: Python (uv), TypeScript (node, npm), Go (go), Rust (cargo), Java (java).");
    expect(block).not.toContain("It lacks, to build:");
  });

  it("partitions ready and missing languages in catalogue order", () => {
    const available = new Set(["uv", "node", "go"]);
    const block = toolchainsBlock((cmd) => available.has(cmd));
    expect(block).toContain("It can build and test now: Python (uv), Go (go).");
    expect(block).toContain("It lacks, to build: TypeScript (node, npm), Rust (cargo), Java (java) - not installed.");
  });

  it("uses the machine's tools by default", () => {
    const block = toolchainsBlock();
    expect(block).toContain("<toolchains on this machine>");
    expect(block).toContain("</toolchains on this machine>");
  });
});
