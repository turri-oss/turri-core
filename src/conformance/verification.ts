import { basename } from "node:path";
import { abandonWork, digestFiles, diffFiles, type WorkStart } from "../codebase/index.ts";
import { EnvironmentError } from "../sandbox/index.ts";

// Adding tests is fine. Changing the checks that already judged the application, or adding
// exclusions to get a new suite through those checks, is not a conformance repair.
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:^|\/)(?:test_|spec_)|(?:[._-](?:test|spec)|Test)\.[^/]+$/;
const CONFIG =
  /^(?:\.(?:gitignore|prettierignore|eslintignore|prettierrc|eslintrc)(?:\..*)?|(?:vitest|vite|jest|playwright|prettier|eslint)\.config\..+|tsconfig(?:\..+)?\.json|package\.json|pyproject\.toml|pytest\.ini|tox\.ini|setup\.cfg|\.coveragerc|\.gitlab-ci\.yml)$/i;

function verificationFile(file: string): boolean {
  return CONFIG.test(basename(file)) || file.startsWith(".github/workflows/");
}

/** Check on disk, including shell edits. Never let a successful run or the final notes turn waive this check. */
export function protectVerification(buildDir: string, before: Map<string, string>, moduleName: string, start?: WorkStart): void {
  const { added, changed, removed } = diffFiles(before, digestFiles(buildDir));
  const protectedFiles = [...added.filter(verificationFile), ...[...changed, ...removed].filter((file) => verificationFile(file) || TEST.test(file))];
  if (protectedFiles.length === 0) return;
  const missing = `an unchanged application test and verification setup: the conformance pulse changed ${protectedFiles.join(", ")}`;
  abandonWork(start, moduleName, missing);
  throw new EnvironmentError({
    moduleName,
    missing,
    source: "harness",
    neededBy: "independent verification of the application",
    fix: "Keep the application's checks intact. Correct test discovery or the testing scripts separately before retrying.",
  });
}
