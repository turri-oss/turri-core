// No test waits out a provider that is failing: the harness retries at once.
process.env.TURRI_PROVIDER_RETRY_DELAY ??= "0";
// Nor does a test that loads the conversation or a headless run write a ledger into the folder it runs from: the
// ledger's own tests start it themselves.
process.env.TURRI_LEDGER ??= "off";
// No test asks npm for the newest turri: the banner, --version and doctor leave it out.
process.env.TURRI_UPDATE_CHECK ??= "off";
// No test reads the person's global config, ~/.turri/config.turri.yaml: a folder of the test run's own, empty, is the
// global config's - a test that wants one writes it there.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const turriHome = mkdtempSync(join(tmpdir(), "turri-home-"));
process.env.TURRI_HOME = turriHome;
// Nor a command time limit from the environment the tests were started in.
delete process.env.TURRI_COMMAND_TIMEOUT;
import { afterAll } from "vitest";

// Whatever a test file's commands left running on this machine is killed when it finishes: a worker is ended by a
// signal, and what it started would otherwise outlive it.
afterAll(async () => {
  const shellPath = new URL("../../src/sandbox/shell.ts", import.meta.url);
  if (existsSync(shellPath)) {
    const { killAllGroups } = (await import(shellPath.href)) as { killAllGroups: () => void };
    killAllGroups();
  }
  rmSync(turriHome, { recursive: true, force: true });
});
