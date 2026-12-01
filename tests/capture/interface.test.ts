import { describe, expect, it } from "vitest";
import type { Surface } from "../../src/capture/map.ts";
import { interfaceConcept, interfaceDefinition, librarySpecs, modulesReq, namedIn, optionsNotInReference, publicModules, referenceFiles, renderReference } from "../../src/capture/interface.ts";
import { MAX_RESOURCE_CHARS } from "../../src/regenerate/resources.ts";
import type { InterfaceEntry } from "../../src/capture/state.ts";

const option = (name: string): Surface => ({ kind: "option", name });
const command = (name: string): Surface => ({ kind: "command", name });
const route = (name: string): Surface => ({ kind: "route", name });
const env = (name: string): Surface => ({ kind: "env", name });

describe("whether the ***plain names a surface of the code", () => {
  it("names an option by itself, never by a longer one, and one with a short form by its long one", () => {
    expect(namedIn(option("--proxy"), "`--proxy=http:http://10.0.0.1:3128` sends requests through the proxy.")).toBe(true);
    expect(namedIn(option("--proxy"), "`--proxy-all` and `--no-proxy` are refused.")).toBe(false);
    expect(namedIn(option("-v, --verbose"), "`--verbose` prints the request too.")).toBe(true);
    expect(namedIn(option("-q"), "Under `-qq` nothing is printed.")).toBe(false);
  });

  it("names an environment variable as a word of its own", () => {
    expect(namedIn(env("HTTPIE_CONFIG_DIR"), "`$HTTPIE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/httpie`.")).toBe(true);
    expect(namedIn(env("HTTPIE_CONFIG"), "`HTTPIE_CONFIG_DIR` names it.")).toBe(false);
  });

  it("names a command as a word of its own", () => {
    expect(namedIn(command("upgrade"), "`httpie cli sessions upgrade HOST SESSION` rewrites the file.")).toBe(true);
    expect(namedIn(command("upgrade"), "`httpie cli sessions upgrade-all` rewrites every file.")).toBe(false);
  });

  it("names a route by its path, whatever its method, under a prefix, its parameters written any way", () => {
    expect(namedIn(route("GET /notes"), "`POST /notes` adds a :Note:.")).toBe(true);
    expect(namedIn(route("GET /notes"), "`GET /api/notes` answers every :Note:.")).toBe(true);
    expect(namedIn(route("DELETE /notes/<int:note_id>"), "`DELETE /notes/{id}` deletes it.")).toBe(true);
    expect(namedIn(route("GET /notes/:id"), "Fetching `/notes/42` answers the :Note:.")).toBe(true);
    expect(namedIn(route("/notes/(?P<pk>[0-9]+)/"), "`GET /notes/<pk>/` answers it.")).toBe(true);
    expect(namedIn(route("resources notes"), "`GET /notes` lists them.")).toBe(true);
  });

  it("never takes a longer path, or a path inside a word, for a route", () => {
    expect(namedIn(route("GET /notes"), "`GET /notes/{id}` answers one :Note:.")).toBe(false);
    expect(namedIn(route("GET /notes"), "`GET /notebooks` lists them.")).toBe(false);
    expect(namedIn(route("DELETE /notes/<int:note_id>"), "`GET /notes` lists them.")).toBe(false);
    expect(namedIn(route("GET /"), "Its home page answers at `/`.")).toBe(true);
    expect(namedIn(route("GET /"), "Notes and/or tags are listed at `/notes`.")).toBe(false);
  });
});

const entry = (over: Partial<InterfaceEntry>): InterfaceEntry => ({ kind: "option", name: "", aliases: [], choices: [], details: [], where: "cli.py:1", also: [], ...over });
const HTTPIE: InterfaceEntry[] = [
  entry({ kind: "command", name: "http", help: "HTTPie: a CLI, cURL-like tool for humans." }),
  entry({ kind: "argument", name: "URL", command: "http", help: "The request URL." }),
  entry({ name: "--proxy", aliases: ["-x"], command: "http", takes: "PROTOCOL:PROXY_URL", repeatable: true, help: "String mapping\n  protocol to the proxy." }),
  entry({ name: "--ssl", command: "http", choices: ["ssl2.3", "tls1.2"] }),
  entry({ name: "--history-print", command: "http", hidden: true }),
  entry({ kind: "env", name: "HTTPIE_CONFIG_DIR", default: "~/.config/httpie" }),
];

describe("a part's interface reference", () => {
  it("lists every piece exactly - each command with its arguments and options, every name, what it takes, choices, default and help", () => {
    expect(renderReference("httpie", HTTPIE)).toBe(
      [
        "# The interface of httpie",
        "",
        "Every command, argument, option, route and environment variable a user, a client or a script calls - exactly as the original defines them, taken from its code: every name, what each takes, its choices, its default and its help, word for word. What each does is in the ***plain's functional specs.",
        "",
        "## `http`",
        "",
        "help: HTTPie: a CLI, cURL-like tool for humans.",
        "",
        "### Arguments",
        "",
        "- `URL`",
        "  - help: The request URL.",
        "",
        "### Options",
        "",
        "- `--proxy` - also `-x`; takes `PROTOCOL:PROXY_URL`; repeatable",
        "  - help: String mapping\n  protocol to the proxy.",
        "- `--ssl` - one of `ssl2.3`, `tls1.2`",
        "- `--history-print` - hidden from its help",
        "",
        "## Environment variables",
        "",
        "- `HTTPIE_CONFIG_DIR` - default `~/.config/httpie`",
        "",
      ].join("\n"),
    );
  });

  it("is linked by a concept of the part's, named after it", () => {
    expect([interfaceConcept("httpie"), interfaceConcept("short-links")]).toEqual([":HttpieInterface:", ":ShortLinksInterface:"]);
    expect(interfaceDefinition("short-links")).toContain(":ShortLinksInterface: is every command, argument, option, route and environment variable of short-links a user, a client or a script calls, each exactly as [its interface reference](resources/interface/short-links.md) lists it");
  });

  it("is written in parts an agent is shown whole when it is longer than a linked resource is shown", () => {
    const short = renderReference("httpie", HTTPIE);
    expect(referenceFiles("httpie", short)).toEqual([["resources/interface/httpie.md", short]]);
    const entries = (prefix: string, n: number) => Array.from({ length: n }, (_, at) => `- \`${prefix}_${at}(path: str, template_dirs: list[str]) -> tuple[str, dict, list[str]]\` - ${"a public function of the library ".repeat(3).trimEnd()}`);
    const long = ["# The interface of lib", "", "Every command.", "", "## `check`", "", "### Options", "", ...entries("opt", 30), "", "## Public Python imports", "", ...entries("plain_parser.plain_file.fn", 120)].join("\n") + "\n";
    const files = referenceFiles("lib", long);
    expect(files.length).toBeGreaterThan(2);
    expect(files.map(([path]) => path).slice(0, 3)).toEqual(["resources/interface/lib.md", "resources/interface/lib-2.md", "resources/interface/lib-3.md"]);
    for (const [, text] of files) expect(text.length).toBeLessThanOrEqual(MAX_RESOURCE_CHARS);
    // Nothing is lost or repeated: every entry is in exactly one file, each later file says which part it is and what it goes on with.
    const all = files.map(([, text]) => text).join("\n");
    for (const line of long.split("\n").filter((line) => line.startsWith("- "))) expect(all.split(line).length - 1).toBe(1);
    expect(files[0]![1]).toMatch(/^# The interface of lib, part 1 of \d+\n/);
    expect(files[1]![1]).toMatch(/^# The interface of lib, part 2 of \d+\n\n## /);
    expect(files.some(([, text]) => text.includes("## Public Python imports (continued)"))).toBe(true);
    expect(interfaceDefinition("lib", 2)).toContain("each exactly as its interface reference lists it, in 2 parts ([its interface reference, part 1](resources/interface/lib.md), [its interface reference, part 2](resources/interface/lib-2.md)): every name");
  });

  it("keeps a library's modules at the paths its clients import them from, by an implementation req of their own", () => {
    const api = ["- `module plain_parser.cli`", "- `plain_parser.cli.main(argv: list[str] | None=None) -> int`", "- `class plain_parser.exceptions.PlainSyntaxError(Exception)`", "- `module plain_parser.plain_file`", "- `plain_parser.get_filename_from_module_name(module_name: str) -> str`", "- `calc_cli.cli.HELP_TEXT`"].join("\n");
    expect(publicModules(api)).toEqual(["plain_parser.cli", "plain_parser.plain_file"]);
    expect(publicModules(undefined)).toEqual([]);
    expect(modulesReq("plain-parser", ["plain_parser.cli", "plain_parser.plain_file"])).toBe("The :Implementation:'s public modules are those :PlainParserInterface: lists, each at that import path, its names in it: `plain_parser.cli`, `plain_parser.plain_file`.");
  });

  it("asks for a library's public names by functional specs, one a module, each name under the module it is in", () => {
    const api = [
      "- `class plain_parser.PlainFileParseResult - fields: plain_source: dict`",
      "- `module plain_parser.loaders`",
      "- `module plain_parser.plain_file`",
      "- `plain_parser.plain_file.plain_file_parser(plain_source_file_name: str, template_dirs: list[str]) -> tuple[str, dict, list[str]]`",
      "- `module plain_parser.test_plain_file`",
      "- `class plain_parser.test_plain_file.Scenario - fields: id: str`",
      "- `plain_parser.test_plain_file.Scenario.to_dict(self) -> dict`",
      "- `plain_parser.test_plain_file.Scenario.text (property) -> str`",
    ].join("\n");
    const specs = librarySpecs(api);
    expect(specs.map((spec) => spec.funcId)).toEqual(["library-plain-parser", "library-plain-parser-plain-file", "library-plain-parser-test-plain-file", "library-modules"]);
    expect(specs[0]!.text).toBe("The library's package `plain_parser`, which its clients import, has these names, each with the signature given, doing what the functional specs before this one describe - built on their code, not beside it:\n- `class PlainFileParseResult - fields: plain_source: dict`");
    expect(specs[1]!.text).toContain("The library's module `plain_parser.plain_file`, which its clients import from that path, has these names");
    expect(specs[1]!.text).toContain("- `plain_file_parser(plain_source_file_name: str, template_dirs: list[str]) -> tuple[str, dict, list[str]]`");
    expect(specs[2]!.text.split("\n").slice(1)).toEqual(["- `class Scenario - fields: id: str`", "- `Scenario.to_dict(self) -> dict`", "- `Scenario.text (property) -> str`"]);
    expect(specs[3]!.text).toBe("`plain_parser.loaders` is a module of the library its clients import from that path.");
    expect(specs.every((spec) => spec.conformance.length === 0 && spec.acceptance.length === 0)).toBe(true);
    expect(librarySpecs(undefined)).toEqual([]);
  });

  it("takes a name alone for a name of its module, not for a module, and keeps every package's names", () => {
    const api = ["- `calc_cli.cli.HELP_TEXT`", "- `calc_cli.cli.main(argv: List[str]) -> int`", "- `calc_lib.sum(*numbers: int) -> int`"].join("\n");
    const specs = librarySpecs(api);
    expect(specs.map((spec) => spec.funcId)).toEqual(["library-calc-cli-cli", "library-calc-lib"]);
    expect(specs[0]!.text.split("\n").slice(1)).toEqual(["- `HELP_TEXT`", "- `main(argv: List[str]) -> int`"]);
    expect(specs[1]!.text).toContain("The library's package `calc_lib`, which its clients import, has these names");
    expect(publicModules(api)).toEqual([]);
  });

  it("finds the options the ***plain names that the code does not define", () => {
    expect(optionsNotInReference("`--proxy` and `-x`, `--timeout=3`, and `--ssl`.", HTTPIE)).toEqual(["--timeout"]);
  });
});

describe("whether the ***plain names an argument", () => {
  it("names it as a word of its own", () => {
    expect(namedIn({ kind: "argument", name: "REQUEST_ITEM" }, "Each `REQUEST_ITEM` is parsed.")).toBe(true);
    expect(namedIn({ kind: "argument", name: "URL" }, "The `URLS` file.")).toBe(false);
  });
});
