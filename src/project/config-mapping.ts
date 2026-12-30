// YAML document classification and mapping reader for configuration files.
// func-id: [read-settings-file, diagnose-settings]
import { readFileSync } from "node:fs";
import { load as loadYaml } from "js-yaml";

type ConfigDocument =
  | {
      kind: "mapping";
      values: Record<string, unknown>;
    }
  | {
      kind: "empty" | "non-mapping";
    }
  | {
      kind: "invalid";
      error: unknown;
    };

function normalizeExperimentalMapping(values: Record<string, unknown>): void {
  const exp = values.experimental;
  if (!exp || typeof exp !== "object" || Array.isArray(exp)) return;
  const record = exp as Record<string, unknown>;
  const harness = record["minimal-harness"];
  const chat = record["minimal-chat"];
  delete record["minimal-harness"];
  delete record["minimal-chat"];
  if (!("minimal" in record) || record.minimal === undefined) {
    if (typeof harness === "boolean" || typeof chat === "boolean") {
      record.minimal = harness === true || chat === true;
    }
  }
}

/** Keep YAML errors available to diagnostics; settings readers use only mappings. */
export function parseConfigDocument(text: string): ConfigDocument {
  let parsed: unknown;
  try {
    parsed = loadYaml(text);
  } catch (error) {
    return { kind: "invalid", error };
  }
  if (parsed === undefined || parsed === null) return { kind: "empty" };
  if (typeof parsed !== "object" || Array.isArray(parsed)) return { kind: "non-mapping" };
  const values = parsed as Record<string, unknown>;
  normalizeExperimentalMapping(values);
  return { kind: "mapping", values };
}

/** Retain the exact text alongside its keys for comment-preserving edits. */
export function readConfigMapping(path: string): { text: string; values: Record<string, unknown> } | undefined {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const doc = parseConfigDocument(content);
  if (doc.kind !== "mapping") return undefined;
  return { text: content, values: doc.values };
}
