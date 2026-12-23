/**
 * Internal helper for formatting missing linked resource errors.
 * Implements `plain:track-links`.
 */

import path from "node:path";
import { PlainSyntaxError } from "./errors.ts";

// plain:track-links: format missing link error with numbered search directories
export function missingLinkError(target: string, dirs: string[], where = ""): PlainSyntaxError {
  const location = where ? ` (${where})` : "";
  const listed = dirs.map((d, i) => `  ${i + 1}. ${path.resolve(d)}`).join("\n");
  return new PlainSyntaxError(`Plain syntax error: Link ${target} does not exist.${location}\nSearched directories in precedence order:\n${listed}`);
}
