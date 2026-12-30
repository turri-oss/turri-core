// conformance tests of ledger:summarize-failure
import assert from "node:assert/strict";
import test from "node:test";
import { loadLedger } from "./support/ledger.ts";

// conformance scenario short-signature of ledger:summarize-failure
void test("short-signature: fingerprints abc and shortens multiline text to first line with ellipsis", async () => {
  const { firstLine, signatureHash } = await loadLedger();

  assert.strictEqual(signatureHash("abc"), "a9993e364706");
  assert.strictEqual(firstLine("  hello\nnext", 4), "hel…");
});
