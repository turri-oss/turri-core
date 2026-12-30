// conformance tests of system:machine-roots
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario separate-lists of system:machine-roots
await test("separate-lists: Linux list includes /opt while Linux readable list excludes /opt, includes /proc/self and matches macOS", async () => {
  const { LINUX_MACHINE, machineReadable } = await loadSystem();

  const linuxReadable = machineReadable("linux");
  const macosReadable = machineReadable("darwin");

  assert.strictEqual(LINUX_MACHINE.includes("/opt"), true);
  assert.strictEqual(linuxReadable.includes("/opt"), false);
  assert.strictEqual(linuxReadable.includes("/proc/self"), true);
  assert.deepStrictEqual(linuxReadable, macosReadable);
});
