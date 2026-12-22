// Embed in the Bash runner (write this module to the scratch folder and pass the suite as argv[2]).
// Node 22.19+: a file with no registered tests can itself count as a pass. Only a test runner's
// per-file summary of executed tests counts, never that synthetic file pass or the aggregate.
import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

const root = resolve(process.argv[2]);
const files = readdirSync(root, { recursive: true })
  .filter((name) => name.endsWith(".test.ts") && statSync(resolve(root, name)).isFile())
  .sort()
  .map((name) => resolve(root, name));
if (files.length === 0) {
  console.error(`No conformance test files in ${root}.`);
  process.exitCode = 1;
} else {
  const pending = new Set(files);
  const stream = run({ files });
  stream.on("test:fail", () => {
    process.exitCode = 1;
  });
  stream.on("test:summary", (summary) => {
    if (!summary.success) process.exitCode = 1;
    if (summary.file && summary.counts.passed > 0) pending.delete(resolve(summary.file));
  });
  stream.compose(spec).pipe(process.stdout, { end: false });
  stream.on("end", () => {
    if (pending.size) {
      console.error(`No passing, non-skipped tests in: ${[...pending].join(", ")}`);
      process.exitCode = 1;
    }
  });
}
