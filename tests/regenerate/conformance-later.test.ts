import { describe, expect, it } from "vitest";
import { importsFromLaterModules } from "../../src/regenerate/conformance.ts";
import { describeStop } from "../../src/regenerate/stop-report.ts";

describe("conformance tests that need a module built later in the chain", () => {
  const output = [
    "E   ImportError: cannot import name 'parse_plain_source' from 'plain_parser' (/tmp/x/src/plain_parser/__init__.py)",
    "E   ModuleNotFoundError: No module named 'plain_parser.cli'",
    "E   ImportError: cannot import name 'helper' from 'plain_parser' (/tmp/x/src/plain_parser/__init__.py)",
  ].join("\n");

  it("names what the tests import that a module built on this one names, and which module", () => {
    const later = [
      { module: "plain-file-parsing", text: "# parse-source\n`plain_parser.plain_file.parse_plain_source(text)` parses a source." },
      { module: "cli", text: "# check\n`plain_parser.cli.main(argv)` runs `plain-parser check`." },
    ];
    expect(importsFromLaterModules(output, later)).toEqual({ names: ["parse_plain_source", "plain_parser.cli"], modules: ["plain-file-parsing", "cli"] });
  });

  it("finds nothing when no later module names what is missing: the code's own to build", () => {
    expect(importsFromLaterModules(output, [{ module: "cli", text: "nothing of it" }])).toBeUndefined();
    expect(importsFromLaterModules("FAILED test_x.py::test_y - AssertionError", [{ module: "cli", text: "parse_plain_source" }])).toBeUndefined();
  });

  it("is said as a spec placed in the wrong module, with where to move it", () => {
    const said = describeStop({
      moduleName: "exceptions",
      at: "conformance",
      conformance: { runs: [], rounds: 2, stuck: { failure: output, rounds: 2, error: "ImportError", times: 1, later: { names: ["parse_plain_source"], modules: ["plain-file-parsing"] } } },
    });
    expect(said).toContain("its conformance tests import `parse_plain_source`, which plain-file-parsing.plain build - modules built on this one");
    expect(said).toContain("Move the functional specs whose scenarios call them");
  });
});
