import { describe, expect, it } from "vitest";
import { conflictKey, createSpecConflictTool, parseRef, specConflictProblem, type RaisedConflict } from "../../src/conformance/spec-conflict.ts";

// Module app requires base: its codebase, and its conformance suite, hold base's functional specs too.
const app = (funcId: string) => ({ module: "app", funcId });
const base = (funcId: string) => ({ module: "base", funcId });
const scope = { functionalities: [base("store"), base("load"), app("log-in"), app("show-feed"), app("post")], tested: app("post") };

describe("a memento conflict", () => {
  it("names exactly two functional specs, each by its module and a func-id that exists there", () => {
    expect(specConflictProblem(undefined, scope)).toMatch(/exactly two functional specs/);
    expect(specConflictProblem([app("post")], scope)).toMatch(/exactly two functional specs/);
    expect(specConflictProblem([app("post"), app("post")], scope)).toMatch(/exactly two functional specs/);
    expect(specConflictProblem([app("log-in"), app("show-feed"), app("post")], scope)).toMatch(/exactly two functional specs/);
    expect(specConflictProblem([app("post"), app("nope")], scope)).toMatch(/There is no functional spec app:nope/);
    // A func-id is unique in its module only: base's store is not other's.
    expect(specConflictProblem([app("post"), { module: "other", funcId: "store" }], scope)).toMatch(/There is no functional spec other:store/);
    expect(specConflictProblem([app("show-feed"), app("post")], scope)).toBeUndefined();
  });

  it("can cross modules: this module's functional spec and one of a module it requires", () => {
    expect(specConflictProblem([base("store"), app("post")], scope)).toBeUndefined();
  });

  it("raised while testing a functional spec, must include that one - two earlier ones were for their own run", () => {
    expect(specConflictProblem([app("log-in"), app("show-feed")], scope)).toMatch(/Only a conflict with app:post/);
    expect(specConflictProblem([base("store"), base("load")], scope)).toMatch(/Only a conflict with app:post/);
    // A plain diff's run tests no one functional spec: any two will do.
    expect(specConflictProblem([base("store"), app("show-feed")], { functionalities: scope.functionalities })).toBeUndefined();
  });

  it("is the same conflict however its two functional specs are named", () => {
    expect(conflictKey([app("post"), base("store")])).toBe(conflictKey([base("store"), app("post")]));
    expect(conflictKey([app("show-feed"), app("log-in")])).toBe("app:log-in & app:show-feed");
  });

  it("reads a functional spec as module:func-id - one with no module as the module's own", () => {
    expect(parseRef("base:store", "app")).toEqual(base("store"));
    expect(parseRef(" post ", "app")).toEqual(app("post"));
  });
});

describe("report_spec_conflict", () => {
  const call = (tool: ReturnType<typeof createSpecConflictTool>, params: object) =>
    (tool.execute as (...args: unknown[]) => Promise<{ content: Array<{ text: string }>; terminate?: boolean }>)("id", params, undefined, undefined, {});

  it("records a conflict it can raise and ends the agent's turn - the harness counts it", async () => {
    const raised: RaisedConflict[] = [];
    const tool = createSpecConflictTool({ moduleName: "app", scope, onRaise: (conflict) => raised.push(conflict) });
    const result = await call(tool, { functional_specs: ["base:store", "post"], reason: "store keeps every post; post says a draft is never stored." });
    expect(result.terminate).toBe(true);
    expect(result.content[0]!.text).toBe("Recorded. Your turn ends here.");
    expect(raised).toEqual([{ functionalities: [base("store"), app("post")], reason: "store keeps every post; post says a draft is never stored." }]);
  });

  it("refuses at once, saying why, a conflict it cannot raise - and one with no reason - the agent going on", async () => {
    const raised: RaisedConflict[] = [];
    const tool = createSpecConflictTool({ moduleName: "app", scope, onRaise: (conflict) => raised.push(conflict) });
    const earlier = await call(tool, { functional_specs: ["log-in", "show-feed"], reason: "They disagree." });
    expect(earlier.terminate).toBeUndefined();
    expect(earlier.content[0]!.text).toMatch(/^Not recorded\. Only a conflict with app:post/);
    const unknown = await call(tool, { functional_specs: ["post", "nope"], reason: "They disagree." });
    expect(unknown.content[0]!.text).toMatch(/There is no functional spec app:nope/);
    const unsaid = await call(tool, { functional_specs: ["post", "log-in"], reason: " " });
    expect(unsaid.content[0]!.text).toBe("Not recorded. Say why they cannot both hold, in reason.");
    expect(raised).toEqual([]);
  });

  it("tells the agent, in its description, which functional spec one of the two must be", () => {
    expect(createSpecConflictTool({ moduleName: "app", scope, onRaise: () => {} }).description).toContain(
      "One of the two must be app:post, the functional spec under test.",
    );
    expect(createSpecConflictTool({ moduleName: "app", scope: { functionalities: scope.functionalities }, onRaise: () => {} }).description).not.toContain(
      "must be",
    );
  });
});
