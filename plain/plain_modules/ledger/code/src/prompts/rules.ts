// Plain authoring rule discovery, loading, formatting and token summary.
// func-id: supply-rules
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stdlibCatalogue } from "../plain/index.ts";
import { formatPrompt } from "./prompts.ts";

function normalizeRuleName(name: string): string {
  return name.replace(/\.md$/, "").replace(/^concise-specs(?=-|$)/, "concise-memento");
}

/** The minimal chat lists the same enabled rules the full prompt loads, without reading their bodies. */
export function ruleFiles(rulesDir: string, off: readonly string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(rulesDir);
  } catch {
    return [];
  }
  const excluded = new Set(off.map(normalizeRuleName));
  return entries.filter((entry) => entry.endsWith(".md") && !excluded.has(entry.slice(0, -3))).sort();
}

/**
 * The ***plain authoring rules.
 *
 * These are loaded in full into every session's system prompt. They are large - around
 * 40k tokens - and that is the deliberate trade: a rule the model has to decide to go and
 * read is a rule it can skip, and these govern every memento this project writes.
 */
export function loadRules(rulesDir: string, off: readonly string[] = []): Array<{ name: string; content: string }> {
  const files = ruleFiles(rulesDir, off);
  return files.map((file) => {
    const name = file.slice(0, -3);
    let content = readFileSync(join(rulesDir, file), "utf8").trim();
    if (name === "stdlib") {
      content = [content, stdlibCatalogue()].filter(Boolean).join("\n\n");
    }
    return { name, content };
  });
}

/** The block appended to the system prompt. Identical every turn, so it stays cacheable. */
export function formatRulesBlock(rules: Array<{ name: string; content: string }>): string {
  if (rules.length === 0) return "";
  const formatted = rules.map((rule) => `<rule name="${rule.name}">\n${rule.content}\n</rule>`).join("\n\n");
  return formatPrompt("rules/plain-rules", { rules: formatted });
}

export function rulesSummary(rules: Array<{ name: string; content: string }>): string {
  const chars = rules.reduce((sum, rule) => sum + rule.content.length, 0);
  return `${rules.length} rules, ~${Math.round(chars / 4000)}k tokens`;
}
