// conformance tests of context:mask-secrets
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext } from "./support/context.ts";

// conformance scenario split-encoded-secret of context:mask-secrets
void test("split-encoded-secret: masks raw and encoded forms across stream chunks with short values ignored", async () => {
  const { maskingStream, registerSecrets } = await loadContext();

  registerSecrets({
    SHORT: "abc",
    BASE: "abcd",
    FULL: "abcd ef",
  });

  const chunks: Buffer[] = [];
  const stream = maskingStream((chunk) => {
    chunks.push(chunk);
  });

  stream.write(Buffer.from("abc abcd ef abcd%", "utf8"));
  stream.write(Buffer.from("20ef abcd+ef abcd", "utf8"));
  stream.end();

  assert.strictEqual(Buffer.concat(chunks).toString("utf8"), "abc [FULL] [BASE]%20ef [FULL] [BASE]");
});
