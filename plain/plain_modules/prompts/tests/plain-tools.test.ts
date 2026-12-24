// conformance tests of plain:select-context
// conformance tests of plain:inspect-resources
// conformance tests of plain:highlight-source
// conformance tests of plain:locate-changes
// conformance tests of plain:list-stacks

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const plainEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/plain/index.ts"),
).href;

const {
  plainFileParser,
  mementoForFunction,
  collectLinkedResources,
  highlightLine,
  highlightLines,
  roleOf,
  locateDiffLines,
  stdlibTemplates,
  isStack,
  FUNCTIONAL_REQUIREMENTS,
} = await import(plainEntryUrl);

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

// conformance scenario prefix of plain:select-context
test("conformance scenario prefix of plain:select-context", () => {
  const tmpDir = makeTempDir("turri-select-prefix-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "One",
        "",
        "# b",
        "",
        "Two",
        "",
        "# c",
        "",
        "Three",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(appFile, [tmpDir]);
    const [sections, codeVariables] = mementoForFunction(tree, "b");

    assert.deepStrictEqual(sections[FUNCTIONAL_REQUIREMENTS], ["One", "Two"]);
    assert.strictEqual(codeVariables, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario inclusive-limit of plain:inspect-resources
test("conformance scenario inclusive-limit of plain:inspect-resources", () => {
  const tmpDir = makeTempDir("turri-inspect-resources-limit-");
  try {
    writeFile(path.join(tmpDir, "z.md"), "Z\n");
    writeFile(path.join(tmpDir, "a.md"), "A\n");
    writeFile(path.join(tmpDir, "m.md"), "M\n");
    const appFile = path.join(tmpDir, "app.plain");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "See [Z](z.md).",
        "",
        "# b",
        "",
        "See [A](a.md).",
        "",
        "# c",
        "",
        "See [M](m.md).",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(appFile, [tmpDir]);
    const collected: Array<{
      text: string;
      target: string;
      sections: string[];
    }> = [];
    const reached = collectLinkedResources(
      tree,
      collected,
      [FUNCTIONAL_REQUIREMENTS],
      false,
      "b",
    );

    assert.strictEqual(reached, true);
    assert.deepStrictEqual(collected, [
      { text: "A", target: "a.md", sections: [FUNCTIONAL_REQUIREMENTS] },
      { text: "Z", target: "z.md", sections: [FUNCTIONAL_REQUIREMENTS] },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario semantic-spans of plain:highlight-source
test("conformance scenario semantic-spans of plain:highlight-source", () => {
  const lines = [
    "---",
    "module: demo",
    "func_id: add-task",
    "---",
    "***functional specs***",
    "# add-task",
    ":Plain: uses `ok`.",
  ];

  const highlighted = highlightLines(lines) as Array<
    Array<{ text: string; scopes: string[] }>
  >;
  const spansOf = (lineIdx: number) => {
    const line = highlighted[lineIdx];
    assert.ok(line);
    return line.map((t) => [t.text, roleOf(t.scopes)]);
  };

  // module: demo
  assert.deepStrictEqual(spansOf(1), [
    ["module:", "keyword"],
    [" ", undefined],
    ["demo", "module"],
  ]);

  // func_id: add-task
  assert.deepStrictEqual(spansOf(2), [
    ["func_id:", "keyword"],
    [" ", undefined],
    ["add-task", "id"],
  ]);

  // ***functional specs***
  assert.deepStrictEqual(spansOf(4), [["***functional specs***", "section"]]);

  // # add-task
  assert.deepStrictEqual(spansOf(5), [["# add-task", "id"]]);

  // :Plain: uses `ok`.
  assert.deepStrictEqual(spansOf(6), [
    [":Plain:", "concept"],
    [" uses ", undefined],
    ["`ok`", "literal"],
    [".", undefined],
  ]);
});

// conformance scenario heading-role of plain:highlight-source
test("conformance scenario heading-role of plain:highlight-source", () => {
  const { tokens } = highlightLine("# add-task") as {
    tokens: Array<{ text: string; scopes: string[] }>;
  };

  assert.strictEqual(tokens.length, 1);
  const first = tokens[0];
  assert.ok(first);
  assert.strictEqual(first.text, "# add-task");
  assert.strictEqual(roleOf(first.scopes), "id");
});

// conformance scenario authored-link of plain:locate-changes
test("conformance scenario authored-link of plain:locate-changes", () => {
  const files = [
    {
      name: "m.plain",
      text: ["***functional specs***", "# go", "  See [Doc](x.md).  "].join(
        "\n",
      ),
    },
  ];
  const diff = "+  See `[resource]Doc`.";
  const where = locateDiffLines(diff, files);

  assert.deepStrictEqual(where, {
    0: {
      file: "m.plain",
      line: 3,
      section: "***functional specs***",
      written: "  See [Doc](x.md).",
    },
  });
});

// conformance scenario multi-file-markers of plain:locate-changes
test("conformance scenario multi-file-markers of plain:locate-changes", () => {
  const appLines = [
    "***definitions***", // line 1
    "", // line 2
    "- :User: is a person.", // line 3
    "- :Board: is a grid.", // line 4
    "", // line 5
    "***functional specs***", // line 6
    "", // line 7
    "- A :User: sees the :Board:.", // line 8
  ];
  const engineLines = [
    "***definitions***", // line 1
    "", // line 2
    "- :Engine: draws the :Board:.", // line 3
    "", // line 4
    "***implementation reqs***", // line 5
    "", // line 6
    "- Use the engine.", // line 7
  ];

  const diff = [
    `+${appLines[2]}`,
    `+${appLines[7]}`,
    `+${engineLines[2]}`,
    `+${engineLines[6]}`,
  ].join("\n");

  const where = locateDiffLines(diff, [
    { name: "app.plain", text: appLines.join("\n") },
    { name: "template/engine.plain", text: engineLines.join("\n") },
  ]);

  assert.deepStrictEqual(
    [0, 1, 2, 3].map((offset) => [
      where[offset].file,
      where[offset].line,
      where[offset].section,
    ]),
    [
      ["app.plain", 3, "***definitions***"],
      ["app.plain", 8, "***functional specs***"],
      ["template/engine.plain", 3, "***definitions***"],
      ["template/engine.plain", 7, "***implementation reqs***"],
    ],
  );
  assert.strictEqual(where[0].written, appLines[2]);
  assert.strictEqual(where[1].written, appLines[7]);
  assert.strictEqual(where[2].written, engineLines[2]);
  assert.strictEqual(where[3].written, engineLines[6]);
});

// conformance scenario duplicate-lines of plain:locate-changes
test("conformance scenario duplicate-lines of plain:locate-changes", () => {
  const files = [{ name: "m.plain", text: "Same\nSame" }];
  const diff = "+Same\n+Same";
  const where = locateDiffLines(diff, files);

  assert.strictEqual(where[0].file, "m.plain");
  assert.strictEqual(where[0].line, 1);
  assert.strictEqual(where[1].file, "m.plain");
  assert.strictEqual(where[1].line, 2);
});

// conformance scenario test-partner of plain:list-stacks
test("conformance scenario test-partner of plain:list-stacks", () => {
  const tmpDir = makeTempDir("turri-list-stacks-partner-");
  try {
    writeFile(
      path.join(tmpDir, "cli", "demo.plain"),
      "> A demo CLI stack.\n\n***implementation reqs***\n\n- Demo.\n",
    );
    writeFile(
      path.join(tmpDir, "cli", "conformance", "demo.plain"),
      "> Conformance tests for demo.\n\n***test reqs***\n\n- Demo tests.\n",
    );

    const templates = stdlibTemplates(tmpDir) as Array<{
      name: string;
      conformance?: string;
      tests?: string;
    }>;

    const stacks = templates.filter((t) => isStack(t));
    assert.deepStrictEqual(
      stacks.map((s) => s.name),
      ["stdlib/cli/demo"],
    );

    const stack = templates.find((t) => t.name === "stdlib/cli/demo");
    const conformance = templates.find(
      (t) => t.name === "stdlib/cli/conformance/demo",
    );
    assert.ok(stack);
    assert.ok(conformance);
    assert.strictEqual(stack.conformance, "stdlib/cli/conformance/demo");
    assert.strictEqual(conformance.tests, "stdlib/cli/demo");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
