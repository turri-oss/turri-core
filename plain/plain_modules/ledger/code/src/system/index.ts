// Public entry point for the system library.
export { MIN_NODE, PACKAGE_ROOT, coreIdentity, coreVersion, nodeVersionOk } from "./environment.ts";
export { checkNode, describeChecks, verdictOf, type Check, type Level } from "./checks.ts";
export { writeAtomically } from "./atomic-write.ts";
export { LINUX_MACHINE, MACOS_MACHINE, canonicalPath, isFileAt, isFolder, machineReadable } from "./machine-paths.ts";
export { ConcurrencyGate } from "./concurrency.ts";
export { missingToolchain, onThisMachine, spawnAsync, yieldToHost } from "./process.ts";
export {
  STDLIB_LANGUAGES,
  jdkHere,
  jdkHereAsync,
  languagesOnMachine,
  needsAgainst,
  onMachinePath,
  probeCommandVersion,
  readScript,
  scriptAgainstMachine,
  stackOf,
  toolchainCheck,
  versionHere,
  versionHereAsync,
  type MachineNeeds,
  type StackNeed,
} from "./toolchains.ts";
