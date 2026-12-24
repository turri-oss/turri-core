// :Project:
// func-id: [read-settings-file, diagnose-settings]

import { readFileSync } from "node:fs";
import yaml from "js-yaml";

export type ConfigDocument =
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

/** Keep YAML errors available to diagnostics; settings readers use only mappings. */
export function parseConfigDocument(text: string): ConfigDocument {
  let loaded: unknown;
  try {
    loaded = yaml.load(text);
  } catch (error) {
    return { kind: "invalid", error };
  }
  if (loaded === undefined || loaded === null) {
    return { kind: "empty" };
  }
  if (typeof loaded !== "object" || Array.isArray(loaded)) {
    return { kind: "non-mapping" };
  }
  return { kind: "mapping", values: loaded as Record<string, unknown> };
}

/** Retain the exact text alongside its keys for comment-preserving edits. */
export function readConfigMapping(path: string):
  | {
      text: string;
      values: Record<string, unknown>;
    }
  | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const doc = parseConfigDocument(text);
  if (doc.kind !== "mapping") return undefined;
  return { text, values: doc.values };
}
