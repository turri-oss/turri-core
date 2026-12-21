import { readFileSync } from "node:fs";
import { load } from "js-yaml";

type ConfigDocument = { kind: "mapping"; values: Record<string, unknown> } | { kind: "empty" | "non-mapping" } | { kind: "invalid"; error: unknown };

/** Keep YAML errors available to diagnostics; settings readers use only mappings. */
export function parseConfigDocument(text: string): ConfigDocument {
  try {
    const values = load(text);
    if (values === null || values === undefined) return { kind: "empty" };
    if (typeof values !== "object" || Array.isArray(values)) return { kind: "non-mapping" };
    return { kind: "mapping", values: values as Record<string, unknown> };
  } catch (error) {
    return { kind: "invalid", error };
  }
}

/** Retain the exact text alongside its keys for comment-preserving edits. */
export function readConfigMapping(path: string) {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const doc = parseConfigDocument(text);
  return doc.kind === "mapping" ? { text, values: doc.values } : undefined;
}
