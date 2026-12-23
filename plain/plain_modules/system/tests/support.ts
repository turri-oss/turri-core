import path from "node:path";
import { pathToFileURL } from "node:url";

const entryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/system/index.ts"),
).href;
export const system = (await import(
  entryUrl
)) as typeof import("../src/system/index.ts");
