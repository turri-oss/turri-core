import path from "node:path";
import { pathToFileURL } from "node:url";

const entryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/system/index.ts"),
).href;
export const system = (await import(
  entryUrl
)) as typeof import("../src/system/index.ts");

const plainEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/plain/index.ts"),
).href;
export const plain = (await import(
  plainEntryUrl
)) as typeof import("../src/plain/index.ts");
