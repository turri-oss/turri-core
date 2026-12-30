// conformance tests of system:inspect-script
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario wrapped-command of system:inspect-script
await test("wrapped-command: reports missing system path first then deduplicated missing wrapped command, ignoring comments", async () => {
  const { scriptAgainstMachine } = await loadSystem();

  const findings = scriptAgainstMachine("timeout 5s npm test && npm run lint; /usr/bin/java # cargo", {
    has: () => false,
    exists: () => false,
  });

  assert.deepStrictEqual(findings, ["names `/usr/bin/java`, which this machine does not have", "runs `npm`, which is not on this machine's PATH"]);
});
