// conformance tests of plain:highlight-source
// conformance tests of plain:locate-changes
// conformance tests of plain:list-stacks
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { plain } from "./support.ts";

function makeTempDir(prefix: string): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

// conformance scenario heading-role of plain:highlight-source
test("highlight-source: heading-role", () => {
  const { tokens } = plain.highlightLine("# add-task");
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0]?.text, "# add-task");
  assert.equal(plain.roleOf(tokens[0]!.scopes), "id");
});

// conformance scenario semantic-spans of plain:highlight-source
test("highlight-source: semantic-spans", () => {
  const lines = [
    "---",
    "module: demo",
    "func_id: add-task",
    "---",
    "***functional specs***",
    "# add-task",
    ":Language: uses `ok`.",
  ];
  const highlighted = plain.highlightLines(lines);
  assert.equal(highlighted.length, lines.length);
  const toRoles = (idx: number) =>
    highlighted[idx]!.map((t) => ({
      text: t.text,
      role: plain.roleOf(t.scopes),
    }));

  assert.deepEqual(toRoles(1), [
    { text: "module:", role: "keyword" },
    { text: " ", role: undefined },
    { text: "demo", role: "module" },
  ]);
  assert.deepEqual(toRoles(2), [
    { text: "func_id:", role: "keyword" },
    { text: " ", role: undefined },
    { text: "add-task", role: "id" },
  ]);
  assert.deepEqual(toRoles(4), [
    { text: "***functional specs***", role: "section" },
  ]);
  assert.deepEqual(toRoles(5), [{ text: "# add-task", role: "id" }]);
  assert.deepEqual(toRoles(6), [
    { text: ":Language:", role: "concept" },
    { text: " uses ", role: undefined },
    { text: "`ok`", role: "literal" },
    { text: ".", role: undefined },
  ]);
});

// conformance scenario duplicate-lines of plain:locate-changes
test("locate-changes: duplicate-lines", () => {
  const diff = "+Same\n+Same";
  const files = [{ name: "m.plain", text: "Same\nSame\n" }];
  const located = plain.locateDiffLines(diff, files);
  assert.equal(located[0]?.file, "m.plain");
  assert.equal(located[0]?.line, 1);
  assert.equal(located[1]?.file, "m.plain");
  assert.equal(located[1]?.line, 2);
});

// conformance scenario authored-link of plain:locate-changes
test("locate-changes: authored-link", () => {
  const diff = "+  See `[resource]Doc`.";
  const files = [
    {
      name: "m.plain",
      text: "***functional specs***\n# go\n  See [Doc](x.md).  \n",
    },
  ];
  const located = plain.locateDiffLines(diff, files);
  assert.deepEqual(located[0], {
    file: "m.plain",
    line: 3,
    section: "***functional specs***",
    written: "  See [Doc](x.md).",
  });
});

// conformance scenario multi-file-markers of plain:locate-changes
test("locate-changes: multi-file-markers", () => {
  const appLines = [
    "***definitions***",
    "",
    "- :User: is a person.",
    "- :Board: is a grid.",
    "",
    "***functional specs***",
    "",
    "- A :User: sees the :Board:.",
  ];
  const engineLines = [
    "***definitions***",
    "",
    "- :Engine: draws the :Board:.",
    "",
    "***implementation reqs***",
    "",
    "- Use the engine.",
  ];
  const diff = [
    `+${appLines[2]}`,
    `+${appLines[7]}`,
    `+${engineLines[2]}`,
    `+${engineLines[6]}`,
  ].join("\n");
  const located = plain.locateDiffLines(diff, [
    { name: "app.plain", text: appLines.join("\n") },
    { name: "template/engine.plain", text: engineLines.join("\n") },
  ]);
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => [
      located[i]?.file,
      located[i]?.line,
      located[i]?.section,
    ]),
    [
      ["app.plain", 3, "***definitions***"],
      ["app.plain", 8, "***functional specs***"],
      ["template/engine.plain", 3, "***definitions***"],
      ["template/engine.plain", 7, "***implementation reqs***"],
    ],
  );
  assert.equal(located[0]?.written, appLines[2]);
  assert.equal(located[1]?.written, appLines[7]);
  assert.equal(located[2]?.written, engineLines[2]);
  assert.equal(located[3]?.written, engineLines[6]);
});

// conformance scenario test-partner of plain:list-stacks
test("list-stacks: test-partner", () => {
  const dir = makeTempDir("plain-list-stacks-");
  try {
    mkdirSync(path.join(dir, "cli", "conformance"), { recursive: true });
    writeFileSync(path.join(dir, "cli", "demo.plain"), "Demo stack.\n");
    writeFileSync(
      path.join(dir, "cli", "conformance", "demo.plain"),
      "Demo conformance.\n",
    );
    const templates = plain.stdlibTemplates(dir);
    const stack = templates.find((t) => t.name === "stdlib/cli/demo");
    const conf = templates.find(
      (t) => t.name === "stdlib/cli/conformance/demo",
    );
    assert.ok(stack);
    assert.ok(conf);
    assert.equal(plain.isStack(stack), true);
    assert.equal(plain.isStack(conf), false);
    assert.equal(stack.conformance, "stdlib/cli/conformance/demo");
    assert.equal(conf.tests, "stdlib/cli/demo");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
