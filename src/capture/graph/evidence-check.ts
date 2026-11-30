import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Evidence } from "./graph.ts";

/**
 * Agents decide, code checks: every quote an agent gives is grepped at the line it cites - within a couple of lines, its
 * whitespace collapsed - so no behaviour, edge or literal is invented. What is checked is never matched or made by code.
 */

const cache = new Map<string, string[] | null>();

/** A file's lines, read once a capture. */
export function linesOfFile(root: string, path: string): string[] | undefined {
  const key = `${root}\0${path}`;
  if (!cache.has(key)) {
    try {
      cache.set(key, readFileSync(join(root, ...path.split("/")), "utf8").split("\n"));
    } catch {
      cache.set(key, null);
    }
  }
  return cache.get(key) ?? undefined;
}

/** Forget what was read: the codebase a test wrote again. */
export function forgetFiles(): void {
  cache.clear();
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Why a quote is not at the line it cites - or undefined when it is, within `slack` lines either side. */
export function quoteProblem(root: string, evidence: Evidence, slack = 2): string | undefined {
  const lines = linesOfFile(root, evidence.path);
  if (lines === undefined) return `${evidence.path} is not a file of the codebase`;
  if (!Number.isInteger(evidence.line) || evidence.line < 1 || evidence.line > lines.length) return `${evidence.path} has no line ${evidence.line} (it has ${lines.length})`;
  const quote = squash(evidence.quote ?? "");
  if (quote.length < 2) return `quote the code at ${evidence.path}:${evidence.line}`;
  const near = squash(lines.slice(Math.max(0, evidence.line - 1 - slack), evidence.line + slack).join(" "));
  if (near.includes(quote)) return undefined;
  return `\`${quote.slice(0, 80)}\` is not at ${evidence.path}:${evidence.line} - quote the line as it is there`;
}

/** Whether a word the code uses is in any of these files: a concept's code words, a key datum's name. */
export function inFiles(root: string, paths: string[], word: string): boolean {
  const needle = word.trim();
  if (needle === "") return false;
  return paths.some((path) => linesOfFile(root, path)?.some((line) => line.includes(needle)) === true);
}

/** Whether a literal is in a file within `slack` lines of a line. */
export function nearLine(root: string, path: string, line: number, literal: string, slack = 3): boolean {
  const lines = linesOfFile(root, path);
  if (lines === undefined) return false;
  return lines.slice(Math.max(0, line - 1 - slack), line + slack).some((candidate) => candidate.includes(literal));
}
