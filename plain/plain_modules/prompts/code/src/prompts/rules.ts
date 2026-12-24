// :Prompts:
// func-id: supply-rules
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stdlibCatalogue } from "../plain/index.ts";
import { formatPrompt } from "./prompts.ts";

const EXTENSION = /\.md$/;
const LEGACY_EXCLUSION_PREFIX = /^concise-specs(?=-|$)/;
const CURRENT_EXCLUSION_PREFIX = "concise-memento";
const CATALOGUE_RULE = "stdlib";

function normalizeExclusion(name: string): string {
  return name.replace(EXTENSION, "").replace(LEGACY_EXCLUSION_PREFIX, CURRENT_EXCLUSION_PREFIX);
}

/**
 * The ***plain authoring rules.
 *
 * These are loaded in full into every session's system prompt. They are large - around
 * 40k tokens - and that is the deliberate trade: a rule the model has to decide to go and
 * read is a rule it can skip, and these govern every memento this project writes.
 */
export function loadRules(rulesDir: string, off: readonly string[] = []): Array<{ name: string; content: string }> {
  let entries: string[];
  try {
    entries = readdirSync(rulesDir);
  } catch {
    return [];
  }

  const excluded = new Set(off.map(normalizeExclusion));
  const files = entries.filter((entry) => entry.endsWith(".md")).sort();
  const rules: Array<{ name: string; content: string }> = [];

  for (const file of files) {
    const name = file.replace(EXTENSION, "");
    if (excluded.has(name)) continue;
    let content = readFileSync(join(rulesDir, file), "utf8").trim();
    if (name === CATALOGUE_RULE) {
      content = [content, stdlibCatalogue()].filter(Boolean).join("\n\n");
    }
    rules.push({ name, content });
  }

  return rules;
}

/** The block appended to the system prompt. Identical every turn, so it stays cacheable. */
export function formatRulesBlock(rules: Array<{ name: string; content: string }>): string {
  if (rules.length === 0) return "";
  const wrapped = rules.map((rule) => `<rule name="${rule.name}">\n${rule.content}\n</rule>`).join("\n\n");
  return formatPrompt("rules/plain-rules", { rules: wrapped });
}

export function rulesSummary(rules: Array<{ name: string; content: string }>): string {
  const totalChars = rules.reduce((sum, rule) => sum + rule.content.length, 0);
  const thousands = Math.round(totalChars / 4000);
  return `${rules.length} rules, ~${thousands}k tokens`;
}
