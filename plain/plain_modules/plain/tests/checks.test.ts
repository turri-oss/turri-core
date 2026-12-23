// conformance tests of system:report-checks

import assert from "node:assert/strict";
import { test } from "node:test";
import { system } from "./support.ts";

// conformance scenario missing-wins of system:report-checks
test("report-checks: missing-wins", () => {
  const checks = [
    { level: "limited" as const, name: "Shell", detail: "slow" },
    {
      level: "missing" as const,
      name: "Git",
      detail: "absent",
      fix: "install",
    },
  ];
  const verdict = system.verdictOf(checks);
  assert.strictEqual(verdict.ready, false);
  assert.strictEqual(verdict.limited, false);
  assert.strictEqual(
    system.describeChecks(checks),
    "! Shell: slow\n✗ Git: absent\n    → install\n\nNot ready: 1 thing to fix (✗ above).",
  );
});

// conformance scenario limits-only of system:report-checks
test("report-checks: limits-only", () => {
  const limitedOnly = system.verdictOf([
    { level: "limited" as const, name: "Shell", detail: "slow" },
  ]);
  assert.strictEqual(limitedOnly.ready, true);
  assert.strictEqual(limitedOnly.limited, true);

  const empty = system.verdictOf([]);
  assert.strictEqual(empty.ready, true);
  assert.strictEqual(empty.limited, false);
});
