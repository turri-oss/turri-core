import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildConformancePrompt,
  buildPlainDiffPrompt,
  futureOf,
  reviewedMemento,
  scenarioContext,
  type PlainDiffPromptInput,
} from "../../src/regenerate/prompt.ts";
import { codeWork } from "../../src/plan/drift.ts";
import { codeTree } from "../../src/codebase/records.ts";
import { resolveTemplateDirs } from "../../src/plain/files.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
} from "../../src/plain/memento.ts";

const SIMPLE = "tests/data/simple.plain";

/** The coding agent's prompt for a change that adds `demo:mine-two`. */
function codingPrompt(overrides: Partial<PlainDiffPromptInput> = {}): string {
  return buildPlainDiffPrompt({
    moduleName: "demo",
    diff: "@@ -1,2 +1,5 @@\n # mine-one\n Mine one.\n+\n+# mine-two\n+Mine two.",
    mementoSections: {
      [DEFINITIONS]: ["- :App: is a console application."],
      [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: should be in Python."],
      [TEST_REQUIREMENTS]: ["- Tests use unittest."],
      [FUNCTIONAL_REQUIREMENTS]: ["Mine one."],
      [CONFORMANCE_TESTS]: [],
      [ACCEPTANCE_TESTS]: [],
    },
    funcIds: ["mine-one"],
    required: [],
    linkedResources: [],
    empty: false,
    cases: { fresh: false, add: [{ funcId: "mine-two", text: "Mine two." }], patch: [], again: [], delete: [], mechanical: false },
    ...overrides,
  });
}

describe("template directory resolution", () => {
  it("puts the plain file's own directory first", () => {
    const dirs = resolveTemplateDirs(SIMPLE);
    expect(dirs[0]!.endsWith(join("tests", "data"))).toBe(true);
  });

  it("picks up a sibling template directory when there is one", () => {
    const dirs = resolveTemplateDirs("tests/data/templates/code_variables.plain", ["tests/data/plainfileparser"]);
    expect(dirs.some((dir) => dir.endsWith(join("tests", "data", "plainfileparser")))).toBe(true);
  });
});

describe("the coding agent's prompt", () => {
  it("leaves the test plain files out of a change given as the raw diff of the .plain files: scenarios reach it only in <scenarios>", () => {
    const testPlain = [
      "diff --git a/tests/demo/mine-two.plain b/tests/demo/mine-two.plain",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/tests/demo/mine-two.plain",
      "@@ -0,0 +1,9 @@",
      "+---",
      "+module: demo",
      "+func_id: mine-two",
      "+---",
      "+",
      "+***acceptance tests***",
      "+",
      "+# prints-two",
      "+It prints two.",
      "",
    ].join("\n");
    const prompt = codingPrompt({
      diff: `diff --git a/demo.plain b/demo.plain\n--- a/demo.plain\n+++ b/demo.plain\n@@ -1,2 +1,5 @@\n # mine-one\n Mine one.\n+\n+# mine-two\n+Mine two.\n${testPlain}`,
    });
    expect(prompt).toContain("+# mine-two\n+Mine two.");
    expect(prompt).toContain("each\nfunctional spec is a `# <func-id>` heading");
    expect(prompt).not.toContain("It prints two.");
    expect(prompt).not.toContain("tests/demo/mine-two.plain");
  });

  it("withholds the test reqs, which belong to conformance", () => {
    const prompt = codingPrompt();
    expect(prompt).not.toContain("<test reqs>\n");
    expect(prompt).not.toContain("- Tests use unittest.");
  });

  it("lists the required modules' functional specs first, as already implemented, and the module's own after them", () => {
    const prompt = codingPrompt({
      required: [
        { module: "c", funcId: "from-c", spec: "From c." },
        { module: "b", funcId: "from-b", spec: "From b." },
      ],
    });
    const c = prompt.indexOf('<functionality module="c" id="from-c" status="implemented">\nFrom c.');
    const b = prompt.indexOf('<functionality module="b" id="from-b" status="implemented">\nFrom b.');
    const mine = prompt.indexOf('<functionality module="demo" id="mine-one" status="implemented">\nMine one.');
    expect(c).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(c);
    expect(mine).toBeGreaterThan(b);
  });

  it("omits sections that are empty", () => {
    const prompt = codingPrompt({
      mementoSections: {
        [DEFINITIONS]: [],
        [NON_FUNCTIONAL_REQUIREMENTS]: ["- A req."],
        [TEST_REQUIREMENTS]: [],
        [FUNCTIONAL_REQUIREMENTS]: [],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [],
      },
      funcIds: [],
    });
    // The primer names every section's tag; an empty section's own tag is not there.
    expect(prompt).not.toContain("<definitions>\n");
    expect(prompt).not.toContain("<test reqs>\n");
    expect(prompt).not.toContain("<already implemented>\n");
    expect(prompt).not.toContain("<acceptance tests>\n");
  });

  it("embeds linked resource contents, each with the one place in the codebase a copy of it goes", () => {
    const prompt = codingPrompt({ linkedResources: [{ text: "schema.yaml", target: "a/schema.yaml", content: "kind: Example" }] });
    expect(prompt).toContain('<resource name="schema.yaml" path="a/schema.yaml" code-copy="a/schema.yaml">\nkind: Example\n</resource>');
  });

  it("marks a linked resource that is code as code, with no place for a copy of it - it lives elsewhere, and is built on", () => {
    const prompt = codingPrompt({ linkedResources: [{ text: "ingest.py", target: "../src/services/ingest.py", content: "def discover_integrations(): ..." }] });
    expect(prompt).toContain('<resource name="ingest.py" path="../src/services/ingest.py" kind="code">');
    expect(prompt).not.toContain('code-copy="src/services/ingest.py"');
    expect(prompt).toContain("never copy it, nor recreate it or what it belongs to");
  });

  it("says a linked resource is not in the workspace, and that the code keeps at most one copy, where code-copy says", () => {
    const prompt = codingPrompt({ linkedResources: [{ text: "version.json", target: "../resources/version/version.json", content: "{}" }] });
    expect(prompt).toContain('code-copy="resources/version/version.json"');
    expect(prompt).toContain("A linked resource is not in your workspace.");
    expect(prompt).toContain("exactly one copy");
    // An image is looked at, never copied.
    const image = codingPrompt({
      linkedResources: [{ text: "mockup.png", target: "mockup.png", content: "[an image]", image: { mimeType: "image/png", data: "" } as never }],
    });
    expect(image).toContain('<resource name="mockup.png" path="mockup.png" type="image/png">');
  });
});

describe("the coding agent's prompt, in parts: implemented so far, now, and the future", () => {
  // todo: add-task built, list-tasks this pulse's, tag-task - and the :Tag: it uses - still to come. ui, built on todo,
  // not started: never planned, but the future all the same.
  const item = (id: string, markdown: string, scenarios: Array<[string, string]> = [], module?: string) => ({
    id,
    markdown,
    linked_resources: [],
    [CONFORMANCE_TESTS]: scenarios.map(([scenario, text]) => ({ id: scenario, text, linked_resources: [] })),
    [ACCEPTANCE_TESTS]: [],
    ...(module !== undefined ? { module } : {}),
  });
  const todoSpecs = [
    item("add-task", "Add a :Task:.", [["adds", 'Adding "milk" lists "milk".']]),
    item("list-tasks", "List every :Task:, oldest first.", [["in-order", "After adding a then b, the list is a, b."]]),
    item("tag-task", "Give a :Task: a :Tag:.", [["tags", "Tagging milk with shop shows milk [shop]."]]),
  ];
  // ui's chain, as chainMemento lays it out: todo's items below it, tagged with their module.
  const uiChain = {
    [DEFINITIONS]: [
      { markdown: "- :Task: is a to-do item with a title.", module: "todo" },
      { markdown: "- :Tag: is a label on a :Task:.", module: "todo" },
      { markdown: "- :Page: is a web page listing every :Task:." },
    ],
    [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: "- :Implementation: is in Python.", module: "todo" }, { markdown: "- :Page: is served by Flask." }],
    "base functional specs": todoSpecs.map((spec) => ({ ...spec, module: "todo" })),
    [FUNCTIONAL_REQUIREMENTS]: [item("show-page", "Show the :Page:.", [["shows", "Opening / shows the tasks."]]), item("clear", "Clear the list.")],
  } as never;
  const built = codeTree({
    [DEFINITIONS]: ["- :Task: is a to-do item with a title."],
    [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: is in Python."],
    [FUNCTIONAL_REQUIREMENTS]: [todoSpecs[0]],
  });
  const step = codeTree({
    [DEFINITIONS]: ["- :Task: is a to-do item with a title."],
    [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: is in Python."],
    [FUNCTIONAL_REQUIREMENTS]: todoSpecs.slice(0, 2),
  });
  const now = codeWork(built, step);
  const ends = [{ module: "ui", tree: uiChain }];
  const future = futureOf(ends, step, "todo");
  const prompt = codingPrompt({
    moduleName: "todo",
    changes: now,
    mementoSections: {
      [DEFINITIONS]: ["- :Task: is a to-do item with a title."],
      [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: is in Python."],
      [TEST_REQUIREMENTS]: [],
      [FUNCTIONAL_REQUIREMENTS]: ["Add a :Task:."],
      [CONFORMANCE_TESTS]: [],
      [ACCEPTANCE_TESTS]: [],
    },
    funcIds: ["add-task"],
    cases: { fresh: false, add: [{ funcId: "list-tasks", text: "List every :Task:, oldest first." }], patch: [], again: [], delete: [], mechanical: false },
    future,
    scenarios: scenarioContext(ends, "todo", now, future),
  });
  const between = (open: string, close: string) => prompt.slice(prompt.indexOf(open), prompt.indexOf(close));

  it("shows the rest of the memento to the last module of the chain as the future, by module - the modules built on this one too", () => {
    expect(prompt).toContain("The memento reaches you in three parts, kept apart:\n1. Implemented so far");
    expect(prompt).toContain("3. The future - <future>: the rest of the memento, to the last module to be built on this one");
    const later = between("\n<future>\n", "</future>");
    // This module's own still to come, and the module built on it, each under its module.
    expect(later).toContain(
      '<definitions>\n<module name="todo" role="current">\n- :Tag: is a label on a :Task:.\n</module>\n\n<module name="ui">\n- :Page: is a web page listing every :Task:.\n</module>\n</definitions>',
    );
    expect(later).toContain('<implementation reqs>\n<module name="ui">\n- :Page: is served by Flask.\n</module>\n</implementation reqs>');
    expect(later).toContain(
      '<module name="todo" role="current">\n<functionality module="todo" id="tag-task" status="future">\nGive a :Task: a :Tag:.\n</functionality>\n</module>',
    );
    expect(later).toContain(
      '<module name="ui">\n<functionality module="ui" id="show-page" status="future">\nShow the :Page:.\n</functionality>\n\n<functionality module="ui" id="clear" status="future">\nClear the list.\n</functionality>\n</module>',
    );
    // Nothing the other parts give: what is built, and what this pulse builds.
    expect(later).not.toContain("add-task");
    expect(later).not.toContain("list-tasks");
    expect(later).not.toContain(":Task: is a to-do item");
    expect(later).not.toContain(":Implementation: is in Python.");
    const thisPulse = between("\n<memento change>\n", "</memento change>");
    expect(thisPulse).toContain("functional spec `todo:list-tasks`:\n  List every :Task:, oldest first.");
    expect(thisPulse).not.toContain("tag-task");
    expect(prompt).toContain("- Build nothing of <future>: no code, stub, placeholder or test for it.");
  });

  it("puts a functional spec still to change in the future as it will read, and leaves one gone out", () => {
    const changed = futureOf([{ module: "todo", tree: { [FUNCTIONAL_REQUIREMENTS]: [item("add-task", "Add a :Task:, with a due date.")] } }], step, "todo");
    expect(changed.functionalities).toEqual([{ module: "todo", funcId: "add-task", spec: "Add a :Task:, with a due date." }]);
    // Each item once, whatever branch it is reached by.
    const twice = futureOf(
      [ends[0]!, { module: "admin", tree: { "base functional specs": todoSpecs.map((spec) => ({ ...spec, module: "todo" })) } }],
      step,
      "todo",
    );
    expect(twice.functionalities.filter((spec) => spec.funcId === "tag-task")).toHaveLength(1);
  });

  it("shows every functional spec's scenarios, marked with the part it is in, as context - never as tests to write", () => {
    const scenarios = between("<scenarios>\n", "</scenarios>");
    expect(scenarios).toContain(
      '<functionality module="todo" id="add-task" status="implemented">\n<conformance tests>\n# adds\nAdding "milk" lists "milk".\n</conformance tests>\n</functionality>',
    );
    expect(scenarios).toContain('<functionality module="todo" id="list-tasks" status="now">\n<conformance tests>\n# in-order\n');
    expect(scenarios).toContain('<functionality module="todo" id="tag-task" status="future">\n<conformance tests>\n# tags\n');
    expect(scenarios).toContain('<module name="ui">\n<functionality module="ui" id="show-page" status="future">\n<conformance tests>\n# shows\n');
    // A functional spec with no scenarios has none to show.
    expect(scenarios).not.toContain('id="clear"');
    expect(prompt).toContain("never write a scenario out as a\n  unit test, and write no conformance test.");
    // Not as the conformance agent's labels: they are not tests to label.
    expect(prompt).not.toContain("conformance scenario adds of todo:add-task");
  });

  it("is in two parts, with neither block, when nothing is left after the change and no functional spec has scenarios", () => {
    const plain = codingPrompt();
    expect(plain).toContain("The memento reaches you in two parts, kept apart:");
    expect(plain).not.toContain("3. The future");
    expect(plain).not.toContain("<future>");
    expect(plain).not.toContain("<scenarios>");
    expect(codingPrompt({ future: futureOf([{ module: "todo", tree: step }], step, "todo") })).not.toContain("<future>");
    expect(codingPrompt({ empty: true, funcIds: [] })).toContain("Nothing is built yet: the working directory is empty, and the change is the whole memento.");
    // With a future, this change is not the whole memento.
    expect(codingPrompt({ empty: true, funcIds: [], future })).toContain("Nothing is built yet: the working directory is empty.\n");
  });

  it("gives the reviewer the same parts, the future and the scenarios apart from what is new in this work", () => {
    const none = {
      [DEFINITIONS]: [],
      [NON_FUNCTIONAL_REQUIREMENTS]: [],
      [TEST_REQUIREMENTS]: [],
      [FUNCTIONAL_REQUIREMENTS]: [],
      [CONFORMANCE_TESTS]: [],
      [ACCEPTANCE_TESTS]: [],
    };
    const memento = reviewedMemento({
      moduleName: "todo",
      mementoSections: none,
      funcIds: [],
      change: "(a change)",
      future,
      scenarios: scenarioContext(ends, "todo", now, future),
    });
    expect(memento).toMatch(/<\/new in this work>\n<future>\n[\s\S]*<\/future>\n<scenarios>\n/);
    expect(memento).toContain("- <future>: ");
    expect(reviewedMemento({ moduleName: "todo", mementoSections: none, funcIds: [], change: "(a change)" })).not.toContain("<scenarios>");
  });
});

describe("what the other agents are told is already implemented", () => {
  const mementoSections = {
    [DEFINITIONS]: ["- :App: is a console application."],
    [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: should be in Python."],
    [TEST_REQUIREMENTS]: ["- Tests use unittest."],
    [FUNCTIONAL_REQUIREMENTS]: ["Mine one.", "Mine two."],
    [CONFORMANCE_TESTS]: [],
    [ACCEPTANCE_TESTS]: [{ id: "exits", text: "It should exit 0." }],
  };
  const funcIds = ["mine-one", "mine-two"];
  const required = [
    { module: "c", funcId: "from-c", spec: "From c." },
    { module: "b", funcId: "from-b", spec: "From b." },
  ];

  function inOrder(prompt: string) {
    const c = prompt.indexOf('<functionality module="c" id="from-c" status="implemented">');
    const b = prompt.indexOf('<functionality module="b" id="from-b" status="implemented">');
    const mine = prompt.indexOf('<functionality module="demo" id="mine-one" status="implemented">\nMine one.');
    return c > -1 && b > c && mine > b;
  }

  it("the conformance agent: context to set up from, with only the target under test", () => {
    const prompt = buildConformancePrompt({
      moduleName: "demo",
      funcId: "mine-two",
      mementoSections,
      funcIds,
      linkedResources: [],
      manifest: ["app.py"],
      codeDir: "/code",
      required,
    });
    expect(inOrder(prompt)).toBe(true);
    expect(prompt).toContain('<functionality module="demo" id="mine-two">\nMine two.\n</functionality>');
    expect(prompt).not.toContain('module="demo" id="mine-two" status="implemented"');
    expect(prompt).toContain("Test functional spec `demo:mine-two` only.");
  });
});

describe("how to read the memento", () => {
  it("leads every coding prompt: the sections, and the predefined concepts that are never in the definitions", async () => {
    const { mementoPrimer } = await import("../../src/regenerate/prompt.ts");
    const prompt = codingPrompt();
    expect(prompt.startsWith("<how to read the memento>")).toBe(true);
    expect(prompt).toContain(":Implementation: - the system that implements :plainFunctionality:.");
    expect(mementoPrimer({ testReqs: true })).toContain("They carry the same authority as the");
    // What a concept is, the primer says once: the rules after it do not say it again.
    expect(prompt).toContain("Predefined concepts - used in every memento without being defined in it:");
    expect(prompt).not.toContain("defined in <definitions>, or predefined");
    // Every section is named by its tag, one name each: never by its ***heading*** as well.
    for (const tag of ["<definitions>", "<implementation reqs>", "<test reqs>", "<functional specs>", "<linked resources>", "<memento change>"]) {
      expect(mementoPrimer({ testReqs: false })).toContain(`- ${tag}: `);
    }
    // Scenarios are the conformance tests': only the agents that write and judge them are told of them as tests to write.
    expect(mementoPrimer({ testReqs: true })).toContain("- <conformance tests> and <acceptance tests>: ");
    expect(mementoPrimer({ testReqs: false })).not.toContain("<acceptance tests>");
    // The coding agent of a pulse, and its reviewer, are told of them as context - and of the work after the pulse.
    expect(mementoPrimer({ testReqs: false, context: true })).toContain("- <scenarios>: ");
    expect(mementoPrimer({ testReqs: false, context: true })).toContain("They are not unit tests: no unit test carries one out.");
    expect(mementoPrimer({ testReqs: false, context: true })).toContain("- <future>: ");
    expect(mementoPrimer({ testReqs: false })).not.toContain("<future>");
    expect(mementoPrimer({ testReqs: false })).not.toContain("<scenarios>");
    // A functional spec is known by its module and func-id, never by a number.
    expect(mementoPrimer({ testReqs: false })).toContain("`<module>:<func-id>`");
    expect(mementoPrimer({ testReqs: false })).not.toContain("from 1");
    expect(mementoPrimer({ testReqs: false })).not.toMatch(/\*\*\*(definitions|implementation reqs|test reqs|functional specs|acceptance tests)\*\*\*/);
    expect(prompt).toContain("mock or stub the system under test to hide a failure");
    // The coding agent is told the test reqs exist, and that they are not its.
    expect(mementoPrimer({ testReqs: false })).toContain("They are not given to you");
    expect(mementoPrimer({ testReqs: true })).not.toContain("They are not given");
  });
});

describe("a linked resource the conformance tests check against", () => {
  it("is the tests' own copy, in the tests folder: the code's copy is under test with the rest of the code", async () => {
    const { mementoPrimer } = await import("../../src/regenerate/prompt.ts");
    const { testReviewTask } = await import("../../src/review/conformance-review.ts");
    // The agents that write and judge the conformance tests are told so; the coding agent keeps the one copy the code reads.
    expect(mementoPrimer({ testReqs: true })).toContain("That copy is the code's, and under test with the rest of it.");
    expect(mementoPrimer({ testReqs: true })).toContain("reads the tests' own copy, in the tests folder, by\n  its path from the test's own file");
    expect(mementoPrimer({ testReqs: false })).not.toContain("the tests' own copy");
    expect(mementoPrimer({ testReqs: false })).toContain("it keeps exactly one copy, at the path its code-copy names");
    // The conformance agent finds the build's files from where the tests run, and its own beside the test file.
    const mementoSections = {
      definitions: [":HelpText: is the text of [help.txt](resources/help.txt)."],
      "implementation reqs": [],
      "test reqs": ["- pytest."],
      "functional specs": ["Print :HelpText:."],
      conformance_tests: [],
      acceptance_tests: [],
    };
    const conformance = buildConformancePrompt({
      moduleName: "app",
      funcId: "help",
      mementoSections: mementoSections,
      funcIds: ["help"],
      linkedResources: [{ text: "help.txt", target: "resources/help.txt", content: "Usage: calc" }],
      manifest: [],
      codeDir: "/b",
    });
    expect(conformance).toContain(
      "resolved against the current working\n  directory rather than against your test file's own location. The tests' own files - a linked resource's\n  copy among them - are in this folder, found from the test file's own location.",
    );
    expect(conformance).toContain("reads the tests' own copy, in the tests folder");
    // Its reviewer sends back a test that takes what it expects from the build.
    const review = testReviewTask({ buildDir: "/b", conformanceDir: "/t", memento: { moduleName: "app", text: "<memento>" }, functionalities: [] });
    expect(review).toContain(
      "a linked resource it checks against is read from the tests' own copy, in\n  the tests folder - not from the code's copy or another file of the build.",
    );
  });
});

describe("the memento, by the module each part belongs to", () => {
  it("groups every section under the module each item is of - a module below by its name, the current one marked", async () => {
    const { sectionModules } = await import("../../src/regenerate/prompt.ts");
    const tree = {
      [DEFINITIONS]: [{ markdown: "- :User: is a person.", module: "base" }, { markdown: "- :Comment: is a text." }],
      [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: "- :Implementation: is Python.", module: "base" }],
    } as never;
    const prompt = codingPrompt({
      moduleName: "app",
      mementoSections: {
        [DEFINITIONS]: ["- :User: is a person.", "- :Comment: is a text."],
        [NON_FUNCTIONAL_REQUIREMENTS]: ["- :Implementation: is Python."],
        [TEST_REQUIREMENTS]: [],
        [FUNCTIONAL_REQUIREMENTS]: [],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [],
      },
      funcIds: [],
      modules: sectionModules(tree, "app"),
    });
    expect(prompt).toContain(
      '<definitions>\n<module name="base">\n- :User: is a person.\n</module>\n\n<module name="app" role="current">\n- :Comment: is a text.\n</module>\n</definitions>',
    );
    expect(prompt).toContain('<implementation reqs>\n<module name="base">\n- :Implementation: is Python.\n</module>\n</implementation reqs>');
  });

  it("says modules are how the memento is written, not how the code is laid out - one codebase, organised as the implementation reqs say", async () => {
    const { mementoPrimer } = await import("../../src/regenerate/prompt.ts");
    const primer = mementoPrimer({ testReqs: false });
    expect(primer).toContain("Modules are how the");
    expect(primer).toContain("You work only in the codebase of the current module");
    expect(primer).toContain("Organise and write the code as the <implementation reqs> say");
  });
});

describe("functional specs, by the module they belong to", () => {
  it("are grouped under their module, in the order the modules are built on each other, the current one marked", async () => {
    const prompt = codingPrompt({
      moduleName: "top",
      mementoSections: {
        [DEFINITIONS]: [],
        [NON_FUNCTIONAL_REQUIREMENTS]: [],
        [TEST_REQUIREMENTS]: [],
        [FUNCTIONAL_REQUIREMENTS]: ["Top one."],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [],
      },
      funcIds: ["start"],
      required: [
        { module: "base", funcId: "start", spec: "Base one." },
        { module: "base", funcId: "stop", spec: "Base three." },
      ],
    });
    // base's start, then base's stop, then top's start - each with its module: a func-id is unique in its module only.
    expect(prompt).toContain(
      '<already implemented>\n<module name="base">\n<functionality module="base" id="start" status="implemented">\nBase one.\n</functionality>\n\n' +
        '<functionality module="base" id="stop" status="implemented">\nBase three.\n</functionality>\n</module>\n\n' +
        '<module name="top" role="current">\n<functionality module="top" id="start" status="implemented">\nTop one.\n</functionality>\n</module>\n</already implemented>',
    );

    // Regenerating base in top's codebase: top is built on base, so it comes after, and base is the current one.
    const { functionalitiesByModule } = await import("../../src/regenerate/prompt.ts");
    expect(
      functionalitiesByModule(
        [
          { module: "base", funcId: "start", spec: "Base one." },
          { module: "top", funcId: "start", spec: "Top one." },
        ],
        "base",
      ),
    ).toMatch(/^<module name="base" role="current">[\s\S]*<module name="top">/);
  });
});

describe("the build's identity, and the code's build files", () => {
  it("sends every failure back with how to fix it: understand, find the root cause, reproduce, fix, check the whole suite, note it", async () => {
    const { scriptFailure } = await import("../../src/workbench/test-scripts.ts");
    const run = { command: "run_unittests.sh", exitCode: 1, output: "FAILED test_app.py::test_x - AssertionError", timeoutMs: 1 };
    const prompts = [scriptFailure(run, "unit testing"), scriptFailure(run, "conformance testing")];
    for (const prompt of prompts) {
      expect(prompt).toContain("1. Understand the failure.");
      expect(prompt).toContain("2. Find where it comes from.");
      expect(prompt).toContain("3. Reproduce it:");
      expect(prompt).toContain("4. Fix the cause");
      expect(prompt).toContain("5. Check the fix:");
      expect(prompt).toContain("6. Leave in your notes what the cause was");
    }
    expect(prompts[0]).toContain("run just that test with bash - one file, one case");
    expect(prompts[0]).toContain("then the whole suite with run_unit_tests");
    expect(prompts[0]).toContain("4. Fix the cause, in the code");
    // The conformance agent fixes whichever is wrong: a test that misreads the memento, or the code - the test when both could be.
    expect(prompts[1]).toContain("in the test and in the code it reaches");
    expect(prompts[1]).toContain("when both could be, it is the test");
    expect(prompts[1]).toContain("4. Fix the cause where it is: correct a test to what the memento says, or make the code do it");
    expect(prompts[1]).toContain("keep the\n   code's unit tests passing with run_unit_tests");
  });

  it("never loses why something failed: every agent that writes code keeps the cause - the conformance agent too", async () => {
    const { buildConformancePrompt } = await import("../../src/regenerate/prompt.ts");
    const mementoSections = {
      definitions: [],
      "implementation reqs": [],
      "test reqs": ["- pytest."],
      "functional specs": ["Take an order."],
      conformance_tests: [],
      acceptance_tests: [],
    };
    const render = codingPrompt();
    expect(render).toContain("Never lose why something failed");
    expect(render).toContain("Never make the code behave differently when a test runs it");
    const conformance = buildConformancePrompt({
      moduleName: "app",
      funcId: "take-order",
      mementoSections: mementoSections,
      funcIds: ["take-order"],
      linkedResources: [],
      manifest: [],
      codeDir: "/b",
    });
    expect(conformance).toContain("Never lose why something failed");
    expect(conformance).toContain("Never make the code behave differently when a test runs it");
  });

  it("is kept by every agent that writes code - the conformance agent, which fixes the code its tests find wrong, too", async () => {
    const { buildConformancePrompt } = await import("../../src/regenerate/prompt.ts");
    const mementoSections = {
      definitions: [],
      "implementation reqs": [],
      "test reqs": ["- pytest."],
      "functional specs": ["Take an order."],
      conformance_tests: [],
      acceptance_tests: [],
    };
    const render = codingPrompt();
    expect(render).toContain("Keep the build's identity as it is: its name, coordinates, version, package and main class.");
    const conformance = buildConformancePrompt({
      moduleName: "app",
      funcId: "take-order",
      mementoSections: mementoSections,
      funcIds: ["take-order"],
      linkedResources: [],
      manifest: [],
      codeDir: "/b",
    });
    expect(conformance).toContain(
      "Keep the build's identity as it is - its name, coordinates,\n  version, package and main class - unless the memento asks for another.",
    );
    // It reads the code's own build files for what its tests' build points at - never a folder or module name.
    expect(conformance).toContain("take the code's exact name,\ncoordinates and version from its own build files, never from a folder or module name.");
    // The tests and the code are both its own: a failure of the software is fixed in the code, never worked around in the tests.
    expect(conformance).toContain("So is the code, in /b: your\nfile tools and your shell read and write both.");
    expect(conformance).toContain("is\n  fixed in the code, never worked around in the tests");
    expect(conformance).toContain("The code's unit tests are kept passing: run them with run_unit_tests after you change the code.");
    // Nothing of the split it replaced: no other agent to send the code to, no limit of three runs a turn.
    expect(conformance).not.toContain("another agent works out");
    expect(conformance).not.toContain("three times a turn");
    expect(conformance).not.toContain("<how to invoke it>");
  });
});

describe("the code map, in the prompts of the agents that change the code", () => {
  const map = {
    "demo:mine-one": { "src/mine.py": "the mine-one command", "tests/test_mine.py": "its unit tests" },
    "demo:mine-two": { "src/mine.py": "the mine-two command" },
    "base:greet": { "src/greet.py": "" },
  };
  const conformanceSections = {
    definitions: [],
    "implementation reqs": [],
    "test reqs": ["- pytest."],
    "functional specs": ["Mine one."],
    conformance_tests: [],
    acceptance_tests: [],
  };

  it("shows the coding agent where each functional spec's code is, file by file", () => {
    const render = codingPrompt({ codeMap: map });
    expect(render).toContain("<code map>");
    expect(render).toContain("- src/mine.py: demo:mine-one - the mine-one command; demo:mine-two - the mine-two command");
    expect(render).toContain("- src/greet.py: base:greet\n");
    expect(render).not.toContain("Only the files of the functional specs this job touches are listed");
  });

  it("shows only the files of the job's functional specs once the map is too long to show whole", async () => {
    const { codeMapBlock } = await import("../../src/regenerate/prompt.ts");
    const long = { ...map, "demo:other": Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`src/other_${i}.py`, "more"])) };
    const block = codeMapBlock(long, ["demo:mine-one"])!;
    expect(block).toContain("Only the files of the functional specs this job touches are listed");
    expect(block).toContain("- src/mine.py: demo:mine-one - the mine-one command");
    expect(block).not.toContain("src/other_0.py");
    expect(block).not.toContain("demo:mine-two");
    expect(codeMapBlock(long, [])).toBeNull();
    expect(codeMapBlock({}, ["demo:mine-one"])).toBeNull();
  });

  it("shows the coding agent nothing of it when there is none", () => {
    expect(codingPrompt({ codeMap: {} })).not.toContain("<code map>");
    expect(codingPrompt()).not.toContain("<code map>");
  });

  it("shows the conformance agent where the code it tests is", () => {
    const conformance = buildConformancePrompt({
      moduleName: "demo",
      funcId: "mine-one",
      mementoSections: conformanceSections,
      funcIds: ["mine-one"],
      linkedResources: [],
      manifest: [],
      codeDir: "/b",
      codeMap: map,
    });
    expect(conformance).toContain("<code map>");
    expect(conformance).toContain("- tests/test_mine.py: demo:mine-one - its unit tests");
  });

  it("asks the coding agent to mark its code with the functional spec it implements, and the conformance agent to keep the marks true", () => {
    expect(codingPrompt()).toContain("Mark the code with the functional spec it implements");
    const conformance = buildConformancePrompt({
      moduleName: "demo",
      funcId: "mine-one",
      mementoSections: conformanceSections,
      funcIds: ["mine-one"],
      linkedResources: [],
      manifest: [],
      codeDir: "/b",
    });
    expect(conformance).toContain("every file you change has\n  that comment updated in the same edit");
  });

  it("asks the coding agent to open each file with a few lines of what it is, and the conformance agent to keep them true", () => {
    expect(codingPrompt()).toContain("the\n  functional specs whose behaviour is in it, each as `module:func-id` - often several");
    expect(codingPrompt()).toContain("Every file you change, you update its opening comment in the same edit");
    const conformance = buildConformancePrompt({
      moduleName: "demo",
      funcId: "mine-one",
      mementoSections: conformanceSections,
      funcIds: ["mine-one"],
      linkedResources: [],
      manifest: [],
      codeDir: "/b",
    });
    expect(conformance).toContain("Each file opens with a short comment on what it holds and the\n  functional specs whose behaviour is in it.");
  });
});
