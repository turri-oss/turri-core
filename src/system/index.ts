export * from "./doctor-checks.ts";
export * from "./environment.ts";
export * from "./node-check.ts";
export * from "./stack.ts";
import type { DoctorOptions } from "./doctor-checks.ts";
import type { Check } from "./node-check.ts";
/** Whether this machine - and, with `dir`, that project - is ready for turri; loads pi only as it runs. */
export async function doctor(options: DoctorOptions = {}): Promise<Check[]> {
  const { doctor: check } = await import("./setup.ts");
  return check(options);
}
