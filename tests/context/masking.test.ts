import { afterEach, describe, expect, it } from "vitest";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { maskSecrets, maskingStream, maskToolResults, registerSecrets } from "../../src/context/index.ts";
import { forgetSecretsForTests } from "../../src/context/masking.ts";

describe("mask-secrets", () => {
  afterEach(() => {
    forgetSecretsForTests();
  });

  it("masks raw and encoded forms longest-first, preserves registration order on re-register, and streams chunks", () => {
    registerSecrets({ SHORT: "abc", BASE: "abcd", FULL: "abcd ef" });

    expect(maskSecrets("abc abcd ef abcd%20ef abcd+ef abcd")).toBe("abc [FULL] [FULL] [FULL] [BASE]");

    // Streaming across split encoded boundary.
    const chunks: Buffer[] = [];
    const stream = maskingStream((buf) => chunks.push(buf));
    stream.write(Buffer.from("abc abcd ef abcd%", "utf8"));
    stream.write(Buffer.from("20ef abcd+ef abcd", "utf8"));
    stream.end();
    expect(Buffer.concat(chunks).toString("utf8")).toBe("abc [FULL] [BASE]%20ef [FULL] [BASE]");

    // Re-registering updates name without changing tie-break position; later replacements apply inside earlier ones.
    forgetSecretsForTests();
    registerSecrets({ FIRST: "aaaa", SECOND: "XXXX" });
    // Re-registering "aaaa" keeps its place before equal-length "XXXX", so [XXXX] is then masked by SECOND.
    registerSecrets({ XXXX: "aaaa" });
    expect(maskSecrets("aaaa")).toBe("[[SECOND]]");
  });

  it("forwards original buffer unchanged when no secrets or pending text exist", () => {
    const received: Buffer[] = [];
    const stream = maskingStream((buf) => received.push(buf));
    const raw = Buffer.from("plain text", "utf8");
    stream.write(raw);
    stream.end();
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(raw);
  });
});

describe("mask-tool-output", () => {
  afterEach(() => {
    forgetSecretsForTests();
  });

  it("masks text parts of updates and final results while preserving non-text parts, details and identity when unregistered", async () => {
    const calls: unknown[] = [];
    const baseResult = {
      content: [
        { type: "text" as const, text: "key789" },
        { type: "image" as const, data: "key789", mimeType: "image/png" },
      ],
      details: { raw: "key789" },
    };

    const tool = {
      name: "demo",
      label: "Demo",
      description: "Demo tool",
      parameters: {},
      async execute(id, params, signal, onUpdate, ctx) {
        calls.push({ id, params, signal, hasUpdate: onUpdate !== undefined, ctx });
        onUpdate?.(baseResult);
        return baseResult;
      },
    } as ToolDefinition;

    const [wrapped] = maskToolResults([tool]);
    expect(wrapped).toBeDefined();
    expect(wrapped).not.toBe(tool);

    // Without secrets, result identity is preserved.
    const updatesBefore: unknown[] = [];
    const ctx = {} as Parameters<ToolDefinition["execute"]>[4];
    const resUnmasked = await wrapped!.execute("c1", {}, undefined, (u) => updatesBefore.push(u), ctx);
    expect(resUnmasked).toBe(baseResult);
    expect(updatesBefore[0]).toBe(baseResult);

    // With secrets registered, text parts are masked while details and non-text parts are preserved.
    registerSecrets({ KEY: "key789" });
    const updatesAfter: Array<typeof baseResult> = [];
    const resMasked = await wrapped!.execute("c2", { a: 1 }, undefined, (u) => updatesAfter.push(u as typeof baseResult), ctx);
    expect(updatesAfter[0]?.content[0]).toEqual({ type: "text", text: "[KEY]" });
    expect(updatesAfter[0]?.content[1]).toBe(baseResult.content[1]);
    expect(updatesAfter[0]?.details).toEqual({ raw: "key789" });
    expect(resMasked.content[0]).toEqual({ type: "text", text: "[KEY]" });
    expect(resMasked.content[1]).toBe(baseResult.content[1]);
    expect(resMasked.details).toEqual({ raw: "key789" });

    // Omitting onUpdate passes undefined to original tool.
    await wrapped!.execute("c3", {}, undefined, undefined, ctx);
    expect((calls[2] as { hasUpdate: boolean }).hasUpdate).toBe(false);
  });

  it("masks Error messages in place and passes non-Error throws through unchanged", async () => {
    registerSecrets({ SECRET: "tok12345" });
    const originalError = new Error("leaked tok12345 here");
    const nonError = { reason: "tok12345" };

    const errTool = {
      name: "fail_err",
      label: "Fail",
      description: "Throws Error",
      parameters: {},
      async execute() {
        throw originalError;
      },
    } as ToolDefinition;

    const rawTool = {
      name: "fail_raw",
      label: "FailRaw",
      description: "Throws object",
      parameters: {},
      async execute() {
        throw nonError;
      },
    } as ToolDefinition;

    const [wrappedErr, wrappedRaw] = maskToolResults([errTool, rawTool]);
    const ctx = {} as Parameters<ToolDefinition["execute"]>[4];

    let caughtErr: unknown;
    try {
      await wrappedErr!.execute("e1", {}, undefined, undefined, ctx);
    } catch (e) {
      caughtErr = e;
    }
    expect(caughtErr).toBe(originalError);
    expect((caughtErr as Error).message).toBe("leaked [SECRET] here");

    let caughtRaw: unknown;
    try {
      await wrappedRaw!.execute("e2", {}, undefined, undefined, ctx);
    } catch (e) {
      caughtRaw = e;
    }
    expect(caughtRaw).toBe(nonError);
    expect(caughtRaw).toEqual({ reason: "tok12345" });
  });
});
