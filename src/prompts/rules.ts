import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { stdlibCatalogue } from "../plain/index.ts";
import { formatPrompt } from "./prompts.ts";

/** The minimal chat lists the same enabled rules the full prompt loads, without reading their bodies. */
export function ruleFiles(rulesDir: string, off: readonly string[] = []): string[] {
  try {
    // A project's config.turri.yaml can leave rules out (rules-off): by name, with or without .md.
    // Older projects may still use the former names of the three concision rules.
    const left = new Set(off.map((name) => name.replace(/\.md$/, "").replace(/^concise-specs(?=-|$)/, "concise-memento")));
    return readdirSync(rulesDir)
      .filter((entry) => entry.endsWith(".md") && !left.has(basename(entry, ".md")))
      .sort();
  } catch {
    return [];
  }
}

export function loadRules(rulesDir: string, off: readonly string[] = []): Array<{ name: string; content: string }> {
  return ruleFiles(rulesDir, off).map((entry) => {
    const name = basename(entry, ".md");
    const content = readFileSync(join(rulesDir, entry), "utf8").trim();
    // The standard library's rule carries what is in it, read from the templates themselves.
    return { name, content: name === "stdlib" ? [content, stdlibCatalogue()].filter(Boolean).join("\n\n") : content };
  });
}

/** The block appended to the system prompt. Identical every turn, so it stays cacheable. */
export function formatRulesBlock(rules: Array<{ name: string; content: string }>): string {
  if (rules.length === 0) return "";

  const body = rules.map((rule) => `<rule name="${rule.name}">\n${rule.content}\n</rule>`).join("\n\n");

  return formatPrompt("rules/plain-rules", { rules: body });
}

export function rulesSummary(rules: Array<{ name: string; content: string }>): string {
  const chars = rules.reduce((total, rule) => total + rule.content.length, 0);
  return `${rules.length} rules, ~${Math.round(chars / 4000)}k tokens`;
}
