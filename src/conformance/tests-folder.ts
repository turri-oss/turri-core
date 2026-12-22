import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { reportActivity } from "../context/index.ts";
import { record } from "../ledger/index.ts";
import { chooseTests, isWithin, slashed, walledOff, type BuildInto } from "../project/index.ts";

// Never put a second test runner underneath a host test tree. Even if its unit script excludes
// our suite, the application's own runner, static checks and layout tests can still discover it.
const ROOT = "conformance_tests";

/** A checkout may already ignore the conventional name. Check all candidates in one git call. */
function ignoredFolders(code: string, candidates: string[]): Set<string> {
  if (!existsSync(join(code, ".git")) && !existsSync(join(code, ".gitignore"))) return new Set();
  const result = spawnSync("git", ["check-ignore", "--no-index", "--stdin"], {
    cwd: code,
    encoding: "utf8",
    input: candidates.map((name) => `${name}/\n`).join(""),
    windowsHide: true,
  });
  // An application need not have a Git repository of its own.
  return new Set(result.stdout?.split(/\r?\n/).map((name) => name.replace(/\/$/, "")));
}

function availableFolder(place: BuildInto, unitScript?: string): string {
  const candidates = Array.from({ length: 100 }, (_, i) => (i === 0 ? ROOT : `${ROOT}_${i + 1}`));
  const ignored = ignoredFolders(place.code, candidates);
  // Also avoid explicit host targets. This is a conservative check, not a way of inferring
  // discovery globs: those are why we never nest under any existing folder.
  const script = unitScript ? readFileSync(unitScript, "utf8") : "";
  const targets = new Set(script.match(/\bconformance_tests(?:_\d+)?\b/gi)?.map((name) => name.toLowerCase()));
  const entries = new Set(readdirSync(place.code).map((entry) => entry.toLowerCase()));
  const folder = candidates.find((name) => !entries.has(name) && !targets.has(name) && !ignored.has(name) && !isWithin(place.project, join(place.code, name)));
  if (!folder) throw new Error(`No free, tracked ${ROOT} folder in ${place.code}. Check the application's ignore rules.`);
  return folder;
}

/** Only a real conformance run reserves a folder. Never adopt a directory of the person's, even an empty one. */
export function chooseTestsFolder(place: BuildInto, unitScript?: string): string {
  if (place.testsChosen) {
    const { closed, readOnly } = walledOff([place.code]);
    const name = slashed(relative(place.code, place.tests));
    const entry = lstatSync(place.tests, { throwIfNoEntry: false });
    const protectedPath = [...closed, ...readOnly].some((dir) => isWithin(place.tests, dir) || isWithin(dir, place.tests));
    if (protectedPath || (entry && !entry.isDirectory())) throw new Error(`Unsafe conformance folder ${name}. Check ${join(place.state, "place.json")}.`);
    if (dirname(place.tests) === place.code && !/^(?:tests?|__tests__|specs?|src|node_modules|\.plaingit)$/i.test(name)) return place.tests;
    if (entry && readdirSync(place.tests).length > 0) {
      throw new Error(
        `The recorded conformance folder ${name} overlaps the application's tree. Move the suite to a new top-level folder such as ${availableFolder(place, unitScript)} and update "tests" in ${join(place.state, "place.json")} before retrying.`,
      );
    }
  }
  const folder = availableFolder(place, unitScript);
  const at = chooseTests(place, folder);
  record({ kind: "tests.folderChosen", folder }, { project: place.project, module: basename(place.code) });
  reportActivity(`  the conformance tests go in ${folder}`);
  return at;
}
