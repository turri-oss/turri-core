// conformance tests of system:report-checks
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario missing-wins of system:report-checks
await test("missing-wins: missing overrides limited and formats plain text report with LF breaks", async () => {
  const { describeChecks, verdictOf } = await loadSystem();
  const checks = [
    { level: "limited" as const, name: "Shell", detail: "slow" },
    { level: "missing" as const, name: "Git", detail: "absent", fix: "install" },
  ];

  const verdict = verdictOf(checks);
  assert.deepStrictEqual(verdict, {
    ready: false,
    limited: false,
    text: "Not ready: 1 thing to fix (✗ above).",
  });

  const report = describeChecks(checks);
  assert.strictEqual(report, "! Shell: slow\n✗ Git: absent\n    → install\n\nNot ready: 1 thing to fix (✗ above).");
});

// conformance scenario limits-only of system:report-checks
await test("limits-only: limited result makes both flags true and empty input is ready without limits", async () => {
  const { describeChecks, verdictOf } = await loadSystem();

  const limitedVerdict = verdictOf([{ level: "limited", name: "Shell", detail: "slow" }]);
  assert.deepStrictEqual(limitedVerdict, {
    ready: true,
    limited: true,
    text: "Ready, with limits (! above).",
  });

  const emptyVerdict = verdictOf([]);
  assert.deepStrictEqual(emptyVerdict, {
    ready: true,
    limited: false,
    text: "Ready.",
  });
  assert.strictEqual(describeChecks([]), "\n\nReady.");
});
