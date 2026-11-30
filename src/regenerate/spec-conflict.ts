import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/**
 * A spec that contradicts itself, as the conformance agent raises it: two functional specs that cannot both hold,
 * whatever the code does. Nothing in the code or the tests can fix it - the person decides which is meant - so the run
 * stops on it once it has been raised SPEC_CONFLICT_RAISES times for the same two, the agent sent back in between to
 * check both against the spec once more.
 */

/** A functional spec, by the module it is in and its func-id there: a conflict can cross modules. */
export interface FunctionalityRef {
  module: string;
  funcId: string;
}

/** "billing:refund": a functional spec as turri and the person name it. */
export function refLabel(ref: FunctionalityRef): string {
  return `${ref.module}:${ref.funcId}`;
}

/**
 * Which functional specs a spec conflict may name: this module's, and those of the modules it requires - its codebase
 * holds them all, and so does its conformance suite. A functional spec's conformance run can only raise one with the
 * functional spec it tests - a conflict between two earlier ones would have come up when the later of them was tested.
 * A spec diff's run may name any two.
 */
export interface ConflictScope {
  functionalities: FunctionalityRef[];
  /** The functional spec under test, which every conflict raised must include. None for a spec diff. */
  tested?: FunctionalityRef;
  /** For a spec diff: the modules whose functional specs it touches - a module below's, tested in the tip, among them. */
  touchedModules?: string[];
}

const same = (a: FunctionalityRef, b: FunctionalityRef) => a.module === b.module && a.funcId === b.funcId;

/** A conflict's functional specs as they were given, tidied: trimmed, and each once. */
export function conflictRefs(given: Array<{ module?: string; id?: string; funcId?: string }> | undefined): FunctionalityRef[] {
  const refs: FunctionalityRef[] = [];
  for (const item of given ?? []) {
    const ref = { module: (item.module ?? "").trim(), funcId: (item.funcId ?? item.id ?? "").trim() };
    if (ref.module !== "" && ref.funcId !== "" && !refs.some((known) => same(known, ref))) refs.push(ref);
  }
  return refs;
}

/** `module:func-id` as a reference; a name with no module is the module's own. */
export function parseRef(name: string, moduleName: string): FunctionalityRef {
  const given = name.trim();
  const colon = given.lastIndexOf(":");
  return colon === -1 ? { module: moduleName, funcId: given } : { module: given.slice(0, colon).trim(), funcId: given.slice(colon + 1).trim() };
}

/** Why a spec conflict cannot be raised as given, or nothing when it can. */
export function specConflictProblem(functionalities: FunctionalityRef[] | undefined, scope: ConflictScope): string | undefined {
  const refs = conflictRefs(functionalities);
  if (refs.length !== 2) {
    return `A spec conflict names exactly two functional specs, each as module:func-id - it named ${refs.length === 0 ? "none" : refs.map(refLabel).join(", ")}.`;
  }
  const unknown = refs.filter((ref) => !scope.functionalities.some((known) => same(known, ref)));
  if (unknown.length > 0) {
    return `There is no functional spec ${unknown.map(refLabel).join(" or ")}: the functional specs are ${scope.functionalities.map(refLabel).join(", ")}.`;
  }
  if (scope.tested !== undefined && !refs.some((ref) => same(ref, scope.tested!))) {
    return (
      `Only a conflict with ${refLabel(scope.tested)}, the functional spec under test, can be raised now. One between ` +
      `${refs.map(refLabel).join(" and ")} would have come up when the later of them was tested.`
    );
  }
  return undefined;
}

/** The two functional specs of a spec conflict, in a fixed order: the same conflict, however it was named. */
export function conflictKey(functionalities: FunctionalityRef[]): string {
  return sortedRefs(functionalities).map(refLabel).join(" & ");
}

export function sortedRefs(functionalities: FunctionalityRef[]): FunctionalityRef[] {
  return conflictRefs(functionalities).sort(
    (a, b) => a.module.localeCompare(b.module) || a.funcId.localeCompare(b.funcId, undefined, { numeric: true }),
  );
}

/**
 * How many times a spec conflict between the same two functional specs is raised before it counts: once, and once more
 * after the agent checked the tests and the code of both against the spec again.
 */
export const SPEC_CONFLICT_RAISES = 2;

/** A spec conflict as the agent raised it. */
export interface RaisedConflict {
  functionalities: FunctionalityRef[];
  reason: string;
}

/**
 * report_spec_conflict: the conformance agent says the spec contradicts itself. A conflict it cannot raise - not two
 * functional specs, one not in the codebase, none the one under test - is sent back at once; one it can ends its turn,
 * and the harness counts it (`onRaise`).
 */
export function createSpecConflictTool(options: { moduleName: string; scope: ConflictScope; onRaise: (conflict: RaisedConflict) => void }): ToolDefinition {
  const tested = options.scope.tested;
  return defineTool({
    name: "report_spec_conflict",
    label: "Report a spec conflict",
    description:
      "Say that the specification contradicts itself: two functional specs that cannot both hold, so whatever the code " +
      "does, the tests of one of them fail. Only when the tests and the code both follow the specification and it still " +
      "cannot be met - never for a failure you have not understood, nor for one the specification leaves open. It ends " +
      "your turn; the harness sends you back once to check the tests and the code of both again, and stops the run on a " +
      `second report of the same two - the person then decides which is meant.${tested !== undefined ? ` One of the two must be ${refLabel(tested)}, the functional spec under test.` : ""}`,
    promptSnippet: "report_spec_conflict: two functional specs that cannot both hold, whatever the code does",
    parameters: Type.Object({
      functional_specs: Type.Array(Type.String(), {
        description: "The two functional specs, each as module:func-id - in this module, or in one it requires",
      }),
      reason: Type.String({ description: "Why they cannot both hold: what each says, and the input on which they answer differently" }),
    }),
    async execute(_id, params) {
      const given = params as { functional_specs?: string[]; reason?: string };
      const refs = conflictRefs((given.functional_specs ?? []).map((name) => parseRef(name, options.moduleName)));
      const problem = specConflictProblem(refs, options.scope) ?? ((given.reason ?? "").trim() === "" ? "Say why they cannot both hold, in reason." : undefined);
      if (problem !== undefined) return { content: [{ type: "text" as const, text: `Not recorded. ${problem}` }], details: {} };
      options.onRaise({ functionalities: refs, reason: given.reason!.trim() });
      return { content: [{ type: "text" as const, text: "Recorded. Your turn ends here." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
}

/** Sent back after a spec conflict is raised and before it counts: check both once more. */
export function specConflictRecheckPrompt(key: string, reason: string): string {
  return [
    `You reported that ${key} of the specification cannot both hold:`,
    "",
    `<why>\n${reason.trim()}\n</why>`,
    "",
    "It is recorded. Before it is taken as the answer, check the tests and the code of both against the specification",
    "once more: that each test asserts only what its functional spec says and sets up what it needs without undoing what",
    "the other relies on, and that the code does both where they can both be done. If they can, fix what is wrong and",
    "run the suite. If they still cannot, report it again - the run then stops, and the person decides which is meant.",
  ].join("\n");
}
