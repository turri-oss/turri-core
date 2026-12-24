import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ModuleDoesNotExistError, PlainSyntaxError } from "../../src/plain/errors.ts";
import { getFunctionalSpecs } from "../../src/plain/memento.ts";
import { keptForParse, withParseCache } from "../../src/plain/parse-cache.ts";
import { plainFileParser } from "../../src/plain/parser.ts";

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

describe("plain:reuse-parses", () => {
  it("shares values within a synchronous parse scope including nested scopes and clears on exit or error", () => {
    let evals = 0;
    const outer = withParseCache(() => {
      const a = keptForParse("k", () => ++evals);
      const b = withParseCache(() => keptForParse("k", () => ++evals));
      return [a, b];
    });
    expect(outer).toEqual([1, 1]);
    expect(evals).toBe(1);

    const fresh = withParseCache(() => keptForParse("k", () => ++evals));
    expect(fresh).toBe(2);

    expect(() =>
      withParseCache(() => {
        keptForParse("err", () => 1);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(keptForParse("err", () => 99)).toBe(99);
  });

  it("invalidates cached parses on equal-length edits with unchanged mtime and on missing absolute entry creation", () => {
    const dir = makeTempDir("plain-cache-");
    const appPath = join(dir, "app.plain");
    const fixedTime = new Date("2025-01-01T00:00:00Z");

    expect(() => plainFileParser(appPath, [])).toThrow(ModuleDoesNotExistError);
    writeFileSync(appPath, "***implementation reqs***\n- Use ink.\n\n***functional specs***\n# paint\nPrint red.");
    utimesSync(appPath, fixedTime, fixedTime);
    const [, firstTree] = plainFileParser(appPath, []);
    expect(getFunctionalSpecs(firstTree)[0]!.markdown).toBe("Print red.");

    writeFileSync(appPath, "***implementation reqs***\n- Use ink.\n\n***functional specs***\n# paint\nPrint sky.");
    utimesSync(appPath, fixedTime, fixedTime);
    const [, secondTree] = plainFileParser(appPath, []);
    expect(getFunctionalSpecs(secondTree)[0]!.markdown).toBe("Print sky.");

    getFunctionalSpecs(secondTree)[0]!.markdown = "CORRUPTED";
    const [, thirdTree] = plainFileParser(appPath, []);
    expect(getFunctionalSpecs(thirdTree)[0]!.markdown).toBe("Print sky.");
  });

  it("invalidates cached errors and successes when nested link targets are created or deleted", () => {
    const dir = makeTempDir("plain-cache-link-");
    const resDir = join(dir, "resources", "provider");
    mkdirSync(resDir, { recursive: true });
    const appPath = join(dir, "app.plain");
    writeFileSync(
      appPath,
      "***definitions***\n- :Api: is [resources/provider/openapi.yaml](resources/provider/openapi.yaml).\n\n***implementation reqs***\n- Python.\n\n***functional specs***\n# call\nCall :Api:.",
    );

    expect(() => plainFileParser(appPath, [dir])).toThrow(PlainSyntaxError);
    const target = join(resDir, "openapi.yaml");
    writeFileSync(target, "openapi: 3.1.0");
    const [, okTree] = plainFileParser(appPath, [dir]);
    expect(getFunctionalSpecs(okTree)[0]!.id).toBe("call");

    rmSync(target);
    expect(() => plainFileParser(appPath, [dir])).toThrow(/Link resources\/provider\/openapi\.yaml does not exist/);
  });
});
