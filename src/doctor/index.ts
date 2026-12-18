import type { Check } from "../system/index.ts";
import type { DoctorOptions } from "./doctor-checks.ts";

export { asksModels, type DoctorModels, type DoctorOptions } from "./doctor-checks.ts";

/**
 * Whether this machine - and, with `dir`, that project - is ready for turri, as checks: each named, with what to do when
 * it is not. It prints nothing and asks nothing; with `models`, each model is asked for a word, which costs money.
 */
export async function doctor(options: DoctorOptions = {}): Promise<Check[]> {
  // The checks of providers and models load pi: only once doctor runs, so importing `/system` loads none.
  const { doctor: check } = await import("./setup.ts");
  return check(options);
}
