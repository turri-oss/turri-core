import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { measure } from "../../../scripts/complexity.ts";

const paths = process.argv.slice(2);
if (!paths.length) {
  console.error("Usage: node .agents/skills/refactor-function/measure.mjs src/<library>/<file>.ts [...files]");
  process.exitCode = 1;
} else {
  const files = paths.map((path) => {
    const file = relative(process.cwd(), resolve(path)).split(sep).join("/");
    const source = readFileSync(path, "utf8");
    const functions = measure(file, source).map(({ key, line, scores }) => ({ key, line, ...scores }));
    return { file, bytes: Buffer.byteLength(source), functions };
  });
  console.log(JSON.stringify(files, null, 2));
}
