/**
 * `@turri-dev/core/system`: the machine turri runs on - whether it is ready (`doctor`, each check with a stable name),
 * the Node it needs, what an agent's command would change on it, and the core's own version.
 */
export { asksModels, doctor, type DoctorModels, type DoctorOptions } from "../doctor/index.ts";
export { machineChange, machineChangeReason } from "../sandbox/index.ts";
export {
  checkNode,
  coreVersion,
  describeChecks,
  MIN_NODE,
  nodeVersionOk,
  verdictOf,
  type Check,
  type Level,
} from "../system/index.ts";
