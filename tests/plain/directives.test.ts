import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractConceptsFromDefinition } from "../../src/plain/concepts.ts";
import { ImportedModuleWithFunctionalitiesError, PlainSyntaxError } from "../../src/plain/errors.ts";
import { parsePlainSource, plainFileParser, readPlainSourceMetadata } from "../../src/plain/parser.ts";

/** Port of tests/test_directives.py, tests/test_frontmatter.py and tests/test_imports.py. */

const CORE_BODY = "***implementation reqs***\n\n- Core is built in Python.\n\n***functional specs***\n\n# core\nCore works.\n";
const SHARED_BODY = "***definitions***\n\n- :Widget: is a thing the top module uses.\n";
const TOP_BODY =
  "***implementation reqs***\n\n- Top is built in Python.\n\n" +
  "***functional specs***\n\n# top\nTop shows a :Widget:.\n";

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-directives-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(directory: string, moduleName: string, frontmatter: string, body: string): void {
  writeFileSync(join(directory, `${moduleName}.plain`), frontmatter ? `---\n${frontmatter}---\n\n${body}` : body);
}

function writeProject(
  directory: string,
  topFrontmatter: string,
  opts: { coreFrontmatter?: string; sharedFrontmatter?: string } = {},
): void {
  write(directory, "core", opts.coreFrontmatter ?? "", CORE_BODY);
  write(directory, "shared", opts.sharedFrontmatter ?? "", SHARED_BODY);
  write(directory, "top", topFrontmatter, TOP_BODY);
}

describe("directives (0.5 base and imports)", () => {
  it("reads base and imports", () => {
    const dir = tmp();
    writeProject(dir, "base:\n  - core\nimports:\n  - shared\n");
    expect(plainFileParser("top.plain", [dir])[2]).toEqual(["core"]);
  });

  it.each([
    ["requires", "base", "core", "\n  - core"],
    ["requires", "base", "core", " core"],
    ["requires", "base", "core", ""],
    ["requires", "base", "core", " []"],
    ["import", "imports", "shared", "\n  - shared"],
    ["import", "imports", "shared", " shared"],
    ["import", "imports", "shared", ""],
    ["import", "imports", "shared", " []"],
  ])("rejects outdated key %s: (%j) with the rename to %s:", (oldKey, newKey, _target, value) => {
    const dir = tmp();
    writeProject(dir, `${oldKey}:${value}\n`);
    expect(() => plainFileParser("top.plain", [dir])).toThrow(
      new RegExp(`^Plain syntax error: Module 'top' uses \`${oldKey}:\`, an outdated format\\. Rename it to \`${newKey}:\`\\.$`),
    );
  });

  it.each(["core", "shared"] as const)("names %s when an outdated key is below the top module", (module) => {
    const dir = tmp();
    writeProject(
      dir,
      "base:\n  - core\nimports:\n  - shared\n",
      module === "core" ? { coreFrontmatter: "import:\n  - other\n" } : { sharedFrontmatter: "import:\n  - other\n" },
    );
    expect(() => plainFileParser("top.plain", [dir])).toThrow(`Module '${module}' uses \`import:\`, an outdated format`);
  });

  it.each([
    ["requires", "base"],
    ["import", "imports"],
  ])("reports how to preserve both lists when %s: and %s: are both declared", (oldKey, newKey) => {
    const dir = tmp();
    writeProject(dir, `${oldKey}: [first]\n${newKey}: [second]\n`);
    expect(() => plainFileParser("top.plain", [dir])).toThrow(
      `Plain syntax error: Module 'top' declares both \`${oldKey}:\` and \`${newKey}:\`. ` +
        `Merge the entries into \`${newKey}:\` and remove the outdated \`${oldKey}:\` key.`,
    );
  });

  it("gives mixed keys priority over a standalone outdated key", () => {
    const dir = tmp();
    writeProject(dir, "requires: core\nimport: first\nimports: second\n");
    expect(() => plainFileParser("top.plain", [dir])).toThrow(
      "Merge the entries into `imports:` and remove the outdated `import:`",
    );
  });

  it("reports an outdated key without a module name when parsed from source", () => {
    const dir = tmp();
    expect(() => parsePlainSource("---\nrequires:\n  - core\n---\n\n" + CORE_BODY, {}, [dir], [], [])).toThrow(
      /^Plain syntax error: Module uses `requires:`, an outdated format/,
    );
  });

  it("does not treat similar keys or nested mappings as outdated directives", () => {
    const dir = tmp();
    writeProject(
      dir,
      "base: [core]\nimports: [shared]\nrequired_concepts:\n  - :Widget:\ndescription:\n  requires: nothing\n",
    );
    expect(() => plainFileParser("top.plain", [dir])).not.toThrow();
  });
});

describe("frontmatter list key normalization", () => {
  it.each([
    ["imports", "", "List at least one module"],
    ["exported_concepts", "'  '", "List at least one concept"],
    ["base", "[core, null]", "lists an empty entry"],
    ["required_concepts", "[':A:', '  ']", "lists an empty entry"],
    ["base", "{core: x}", "Expected a list, e.g. `base: [module_name]`"],
    ["exported_concepts", "{}", 'Expected a list, e.g. `exported_concepts: [":ConceptName:"]`'],
    ["imports", "[[core]]", "(`['core']`). Expected a module name"],
    ["required_concepts", "[1]", "(`1`). Expected a concept"],
    ["exported_concepts", "\n  - :A:\n  - {}", "(`{}`). Expected a concept"],
  ])("rejects invalid %s: value %s as a syntax error", (directive, value, detail) => {
    let message = "";
    try {
      readPlainSourceMetadata(`---\n${directive}: ${value}\n---\n`, "top");
    } catch (error) {
      expect(error).toBeInstanceOf(PlainSyntaxError);
      message = (error as Error).message;
    }
    expect(message).toContain("Module 'top'");
    expect(message).toContain(`\`${directive}:\``);
    expect(message).toContain(detail);
  });

  it("formats a frontmatter error without a module name", () => {
    expect(() => readPlainSourceMetadata("---\nimports: [1]\n---\n")).toThrow(
      "Module lists an invalid entry under `imports:`",
    );
  });

  it("treats an explicit empty list as no entries", () => {
    const post = readPlainSourceMetadata("---\nbase: []\n---\n");
    expect(post.metadata["base"]).toEqual([]);
  });

  it.each([
    ["exported_concepts", ":A:", [":A:"]],
    ["required_concepts", ":A:, :B:", [":A:", ":B:"]],
  ])("reads unquoted concepts in a block list under %s:", (directive, entry, concepts) => {
    const post = readPlainSourceMetadata(`---\n${directive}:\n  - ${entry}\n---\n`);
    const [item] = post.metadata[directive] as string[];
    expect(extractConceptsFromDefinition(item!)).toEqual([concepts, []]);
  });
});

describe("imports", () => {
  it("rejects an imported module with functionalities, pointing to base instead of imports", () => {
    const text = readFileSync("tests/data/imports/imports_module_with_functionalities.plain", "utf8");
    expect(() => parsePlainSource(text, {}, ["tests/data/imports"], [], [])).toThrow(
      ImportedModuleWithFunctionalitiesError,
    );
    expect(() => parsePlainSource(text, {}, ["tests/data/imports"], [], [])).toThrow(
      "use 'base' instead of 'imports'",
    );
  });

  it("treats a scalar imports value as a list of one", () => {
    const [, marshalled] = plainFileParser("scalar_import_main.plain", ["tests/data/imports"]);
    expect((marshalled["implementation reqs"] as Array<{ markdown: string }>).map((req) => req.markdown)).toEqual([
      "- A requirement from the imported module.",
      '- The main executable file should be called "hello_world.py".',
    ]);
  });

  it("requires a scalar required_concepts entry to be defined by the importer", () => {
    const dir = tmp();
    writeFileSync(
      join(dir, "lib.plain"),
      '---\nrequired_concepts: ":Needed:"\n---\n\n***implementation reqs***\n\n- A req.\n',
    );
    writeFileSync(join(dir, "top.plain"), "---\nimports: [lib]\n---\n\n***functional specs***\n\n# main\nDisplay text.\n");
    expect(() => plainFileParser("top.plain", [dir])).toThrow("Missing required concepts: :Needed:");
  });
});
