import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCopyResourceTool, isCodeResource, loadLinkedResources, resourceFolderOf } from "../../src/regenerate/resources.ts";

let project: string;
let code: string;
const fixture = `--batch\n${"x".repeat(20_000)}\n--batch--\n`;
beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-copy-resource-")));
  code = join(project, "plain_modules", "app", "code");
  mkdirSync(code, { recursive: true });
  mkdirSync(join(project, "resources", "batch"), { recursive: true });
  writeFileSync(join(project, "resources", "batch", "list_response.txt"), fixture);
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const resources = () =>
  loadLinkedResources(
    {
      "functional specs": [
        {
          markdown: "- Parse [the LIST response](resources/batch/list_response.txt).",
          linked_resources: [{ text: "the LIST response", target: "resources/batch/list_response.txt" }],
        },
      ],
    },
    null,
    [project],
    resourceFolderOf(code),
  );
const call = (tool: { execute: unknown }, params: object) =>
  (tool.execute as (id: string, p: object) => Promise<{ content: Array<{ text: string }> }>)("id", params).then((result) => result.content[0]!.text);

describe("a linked resource longer than the prompt shows", () => {
  it("is shown cut, saying how long it is whole, where the rest is and to look there for what is not shown", () => {
    const [resource] = resources();
    const whole = join(project, "plain_modules", ".turri", "memento", "app", "resources", "batch", "list_response.txt");
    expect(resource!.cutFrom).toBe(fixture.length);
    expect(resource!.whole).toBe(whole.split("\\").join("/"));
    expect(resource!.content).toContain(
      `cut here: ${fixture.length} characters whole - the rest is in ${resource!.whole}, read only: when what you need is not above, read or grep it there]`,
    );
  });

  it("is whole, byte for byte, in the module's resource folder - outside the codebase, which the scratch's ignore keeps out of history", () => {
    resources();
    expect(readFileSync(join(project, "plain_modules", ".turri", "memento", "app", "resources", "batch", "list_response.txt"), "utf8")).toBe(fixture);
    expect(readFileSync(join(project, "plain_modules", ".turri", ".gitignore"), "utf8")).toMatch(/^\*$/m);
    expect(readdirSync(code)).toEqual([]);
  });

  it("leaves in the resource folder only the files of the job loading it, the last job's gone", () => {
    const stale = join(resourceFolderOf(code), "resources", "gone.md");
    mkdirSync(join(resourceFolderOf(code), "resources"), { recursive: true });
    writeFileSync(stale, "an earlier job's");
    resources();
    expect(readdirSync(join(resourceFolderOf(code), "resources"))).toEqual(["batch"]);
  });

  it("is read by the agent's file tools and its shell where the prompt says it is, and written by neither", async () => {
    const { confinedTools } = await import("../../src/agent/confine.ts");
    const [resource] = resources();
    const fence = confinedTools({ workdir: code, read: [code, resourceFolderOf(code)], write: [code], noBash: true });
    const tool = (name: string) =>
      fence.tools.find((candidate) => candidate.name === name)! as unknown as {
        execute: (id: string, p: object, ...rest: unknown[]) => Promise<{ content: Array<{ text?: string }> }>;
      };
    const read = await tool("read").execute("id", { path: resource!.whole!, offset: 1, limit: 1 });
    expect(read.content[0]!.text).toContain("--batch");
    await expect(tool("write").execute("id", { path: resource!.whole!, content: "changed" })).rejects.toThrow(/outside this agent's write directory/);
    expect(fence.note).toContain(resourceFolderOf(code));
  });

  it("is copied whole, byte for byte, to its code-copy path in the agent's folder - or where it says, never outside it", async () => {
    const tool = createCopyResourceTool({ resources: resources(), dir: code });
    expect(await call(tool, { path: "resources/batch/list_response.txt" })).toContain(
      "Copied resources/batch/list_response.txt whole to resources/batch/list_response.txt",
    );
    expect(readFileSync(join(code, "resources", "batch", "list_response.txt"), "utf8")).toBe(fixture);
    await call(tool, { path: "resources/batch/list_response.txt", to: "src/test/resources/list.txt" });
    expect(readFileSync(join(code, "src", "test", "resources", "list.txt"), "utf8")).toBe(fixture);
    expect(await call(tool, { path: "resources/batch/list_response.txt", to: "../../escape.txt" })).toMatch(/^Not copied: .* is not inside your folder/);
    expect(await call(tool, { path: "resources/other.txt" })).toContain("No linked resource resources/other.txt");
  });
});

describe("a linked resource that is code", () => {
  it("is told apart from data by its name - a source file or a build manifest - and a fixture, a schema or a sample is data", () => {
    for (const code of [
      "../src/services/ingest.py",
      "lib/client.ts",
      "Main.java",
      "../requirements.txt",
      "package.json",
      "pom.xml",
      "build.gradle.kts",
      "go.mod",
    ])
      expect(isCodeResource(code), code).toBe(true);
    for (const data of ["resources/batch/list_response.txt", "openapi.yaml", "schema.json", "samples/contacts.csv", "mapping.md"])
      expect(isCodeResource(data), data).toBe(false);
  });

  it("is never copied in - as a host's ingest.py and requirements.txt were, and a host built around them - and data still is", async () => {
    mkdirSync(join(project, "src", "services"), { recursive: true });
    writeFileSync(join(project, "src", "services", "ingest.py"), "def discover_integrations(): ...\n");
    writeFileSync(join(project, "requirements.txt"), "fastapi\n");
    const loaded = loadLinkedResources(
      {
        "functional specs": [
          {
            markdown: "- Plug in.",
            linked_resources: [
              { text: "ingest", target: "src/services/ingest.py" },
              { text: "manifest", target: "requirements.txt" },
              { text: "the LIST response", target: "resources/batch/list_response.txt" },
            ],
          },
        ],
      },
      null,
      [project],
      resourceFolderOf(code),
    );
    const tool = createCopyResourceTool({ resources: loaded, dir: code });
    expect(await call(tool, { path: "src/services/ingest.py" })).toMatch(/^Not copied: src\/services\/ingest\.py is code .* never copy it, nor recreate it/);
    expect(await call(tool, { path: "requirements.txt" })).toMatch(/^Not copied: requirements\.txt is code/);
    expect(await call(tool, { path: "resources/batch/list_response.txt" })).toContain("Copied");
    expect(readdirSync(code).sort()).toEqual(["resources"]);
  });
});
