import { readFileSync } from "node:fs";
import { load } from "js-yaml";

type ConfigDocument = { kind: "mapping"; values: Record<string, unknown> } | { kind: "empty" | "non-mapping" } | { kind: "invalid"; error: unknown };

/** Read the two earlier experimental switches as one. Writing the setting replaces both old keys. */
function normaliseExperiments(values: Record<string, unknown>): void {
  const raw = values.experimental;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { "minimal-harness": harness, "minimal-chat": chat, ...settings } = raw as Record<string, unknown>;
  if (harness === undefined && chat === undefined) return;
  const previous = [harness, chat].filter((value) => typeof value === "boolean");
  if (!("minimal" in settings) && previous.length) settings.minimal = previous.includes(true);
  values.experimental = settings;
}

/** Keep YAML errors available to diagnostics; settings readers use only mappings. */
export function parseConfigDocument(text: string): ConfigDocument {
  try {
    const values = load(text);
    if (values === null || values === undefined) return { kind: "empty" };
    if (typeof values !== "object" || Array.isArray(values)) return { kind: "non-mapping" };
    const mapping = values as Record<string, unknown>;
    normaliseExperiments(mapping);
    return { kind: "mapping", values: mapping };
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
