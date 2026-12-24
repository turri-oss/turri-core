import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { attempt, conceptsOf, namesIn, readModule } from "../../src/plain/module-concepts.ts";
import { functionalitiesOf } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:inspect-concepts", () => {
  it("lists visible concepts with body-only definitions, origins, export-first order, and built-ins last", () => {
    const dir = makeTempDir("plain-concepts-of-");
    writeFileSync(join(dir, "shared.plain"), "***definitions***\n- :Money: is an amount in euros.");
    writeFileSync(
      join(dir, "base.plain"),
      '---\nexported_concepts: [":Order:"]\n---\n***definitions***\n- :User: is a person who signs up.\n- :Order: is what a :User: pays for.\n- :Secret: is hidden.\n\n***implementation reqs***\n- Req.\n\n***functional specs***\n# go\nUse :Order:.',
    );
    const appPath = join(dir, "app.plain");
    writeFileSync(
      appPath,
      "---\nimports: [shared]\nbase: [base]\n---\n***definitions***\n- :Cart: is the :Order: a :User: is making, priced in :Money:.\n- :Person:, :Buyer: **pays** a :User:.\n\n***implementation reqs***\n- Req.\n\n***functional specs***\n# show\nShow :Cart:.",
    );

    const all = conceptsOf(appPath, [dir]);
    const userConcepts = all.filter((c) => c.module !== null);
    expect(userConcepts).toEqual([
      { concept: ":Money:", definition: "is an amount in euros.", module: "shared" },
      { concept: ":Cart:", definition: "is the :Order: a :User: is making, priced in :Money:.", module: "app" },
      { concept: ":Person:", definition: "**pays** a :User:.", module: "app" },
      { concept: ":Buyer:", definition: "**pays** a :User:.", module: "app" },
      { concept: ":Order:", definition: "is what a :User: pays for.", module: "base" },
      { concept: ":User:", definition: "is a person who signs up.", module: "base" },
    ]);
    expect(all.some((c) => c.concept === ":Implementation:" && c.module === null)).toBe(true);
  });

  it("recovers gracefully without throwing on malformed YAML, missing imports/bases, or missing link targets", () => {
    const dir = makeTempDir("plain-recover-");
    writeFileSync(join(dir, "shared.plain"), "***definitions***\n- :Token: is a token.");
    const brokenPath = join(dir, "broken.plain");
    writeFileSync(
      brokenPath,
      "---\nimports: [absent, shared]\nbase: [nowhere]\n---\n***definitions***\n- :Local: is local.\n\n***implementation reqs***\n- Req.\n\n***functional specs***\n# show\nSee [Guide](guide.md).",
    );

    const read = readModule("broken", brokenPath, [dir]);
    expect(read.parsed).toBeDefined();
    expect(functionalitiesOf(read.parsed!.plainSource)[0]!.id).toBe("show");
    const pairs = conceptsOf(brokenPath, [dir])
      .filter((c) => c.module !== null)
      .map((c) => [c.concept, c.module]);
    expect(pairs).toEqual([
      [":Token:", "shared"],
      [":Local:", "broken"],
    ]);

    writeFileSync(brokenPath, "---\nimports: [shared\n---\n***definitions***\n- :Local: is local.");
    expect(readModule("broken", brokenPath, [dir]).parsed).toBeUndefined();
    expect(conceptsOf(brokenPath, [dir]).some((c) => c.concept === ":Implementation:")).toBe(true);

    expect(
      attempt(() => {
        throw new Error("fail");
      }),
    ).toBeUndefined();
    expect(namesIn([" a ", "", 42])).toEqual(["a"]);
  });
});
