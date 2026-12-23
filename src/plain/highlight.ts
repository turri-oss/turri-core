/*
 * TextMate-style syntax highlighting for `.plain` source using `plain.tmLanguage.json`.
 * Implements `plain:highlight-source`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** A piece of a line, and the scopes it is in, outermost first. */
export interface Token {
  text: string;
  scopes: string[];
}

/** Where the lines so far leave off - the blocks open at the end of the last one - to give back with the next line. Opaque. */
export interface HighlightState {
  readonly __highlightState: true;
}

/**
 * What a piece of ***plain is, for its colour: a section's header, a concept, a link, text in quotes or
 * backticks, a front matter key, a module a front matter names, a comment, a list's bullet, the `# <id>` heading of a
 * functional spec or a scenario.
 */
export type PlainRole = "section" | "concept" | "link" | "literal" | "keyword" | "module" | "comment" | "bullet" | "id";

interface TmRule {
  name?: string;
  match?: string;
  begin?: string;
  end?: string;
  include?: string;
  patterns?: TmRule[];
  captures?: Record<string, { name?: string }>;
}

interface TmGrammar {
  patterns?: TmRule[];
  repository?: Record<string, TmRule>;
}

interface InternalState {
  stack: Array<{ rule: TmRule; scope?: string }>;
}

let cachedGrammar: TmGrammar | null | undefined;

function loadGrammar(): TmGrammar | null {
  if (cachedGrammar !== undefined) return cachedGrammar;
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const raw = fs.readFileSync(path.join(dir, "plain.tmLanguage.json"), "utf-8");
    cachedGrammar = JSON.parse(raw) as TmGrammar;
  } catch {
    cachedGrammar = null;
  }
  return cachedGrammar;
}

function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "dg");
  } catch {
    return null;
  }
}

function expandInclude(key: string, repo: Record<string, TmRule>, visited: Set<string>): TmRule[] {
  if (visited.has(key)) return [];
  const target = repo[key];
  if (!target) return [];
  visited.add(key);
  const res = target.patterns ? expandRules(target.patterns, repo, visited) : [target];
  visited.delete(key);
  return res;
}

function expandRules(rules: TmRule[], repo: Record<string, TmRule>, visited: Set<string>): TmRule[] {
  const out: TmRule[] = [];
  for (const r of rules) {
    if (r.include?.startsWith("#")) {
      out.push(...expandInclude(r.include.slice(1), repo, visited));
    } else {
      out.push(r);
    }
  }
  return out;
}

function coalesceTokens(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    if (!t.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.scopes.length === t.scopes.length && prev.scopes.every((s, i) => s === t.scopes[i])) {
      prev.text += t.text;
    } else {
      out.push({ text: t.text, scopes: [...t.scopes] });
    }
  }
  return out;
}

interface CaptureSpan {
  start: number;
  end: number;
  scope: string;
}

interface MatchCandidate {
  index: number;
  len: number;
  scope?: string;
  isEnd: boolean;
  beginRule?: TmRule;
  captures?: CaptureSpan[];
}

function matchRuleAt(line: string, pos: number, rule: TmRule): MatchCandidate | null {
  const pat = rule.match ?? rule.begin;
  const re = pat ? compileRegex(pat) : null;
  if (!re) return null;
  re.lastIndex = pos;
  const m = re.exec(line);
  if (!m) return null;
  const captures: CaptureSpan[] = [];
  if (rule.captures && m.indices) {
    for (const [key, cap] of Object.entries(rule.captures)) {
      const idx = Number(key);
      const span = m.indices[idx];
      if (cap?.name && span && span[0] < span[1]) {
        captures.push({ start: span[0], end: span[1], scope: cap.name });
      }
    }
    captures.sort((a, b) => a.start - b.start);
  }
  return {
    index: m.index,
    len: m[0].length,
    scope: rule.name,
    isEnd: false,
    beginRule: rule.begin ? rule : undefined,
    captures: captures.length > 0 ? captures : undefined,
  };
}

function findBestMatch(line: string, pos: number, rules: TmRule[], endPattern?: string): MatchCandidate | null {
  let best: MatchCandidate | null = null;
  const endRe = endPattern ? compileRegex(endPattern) : null;
  if (endRe) {
    endRe.lastIndex = pos;
    const m = endRe.exec(line);
    if (m) best = { index: m.index, len: m[0].length, isEnd: true };
  }
  for (const rule of rules) {
    const cand = matchRuleAt(line, pos, rule);
    if (cand && (!best || cand.index < best.index)) best = cand;
  }
  return best;
}

function emitCapturedTokens(line: string, best: MatchCandidate, nextScopes: string[], tokens: Token[]): void {
  let cur = best.index;
  const end = best.index + best.len;
  for (const cap of best.captures ?? []) {
    if (cap.start > cur) tokens.push({ text: line.slice(cur, cap.start), scopes: nextScopes });
    if (cap.end > cap.start) tokens.push({ text: line.slice(cap.start, cap.end), scopes: [...nextScopes, cap.scope] });
    cur = Math.max(cur, cap.end);
  }
  if (cur < end) tokens.push({ text: line.slice(cur, end), scopes: nextScopes });
}

// plain:highlight-source: highlight a single line of plain source, carrying multiline state
/**
 * One line of ***plain, highlighted: its tokens, and the state the next line starts from - the blocks
 * still open at its end.
 */
export function highlightLine(line: string, state?: HighlightState): { tokens: Token[]; state: HighlightState } {
  const grammar = loadGrammar();
  const internal: InternalState = state ? { stack: [...(state as unknown as InternalState).stack] } : { stack: [] };
  if (!grammar?.patterns) {
    return { tokens: line ? [{ text: line, scopes: [] }] : [], state: internal as unknown as HighlightState };
  }

  const repo = grammar.repository ?? {};
  const tokens: Token[] = [];
  let pos = 0;

  while (pos < line.length) {
    const activeScopes = internal.stack.map((s) => s.scope).filter((s): s is string => Boolean(s));
    const top = internal.stack[internal.stack.length - 1];
    const rules = expandRules(top?.rule.patterns ?? grammar.patterns, repo, new Set());
    const best = findBestMatch(line, pos, rules, top?.rule.end);

    if (!best) {
      tokens.push({ text: line.slice(pos), scopes: activeScopes });
      break;
    }
    if (best.index > pos) {
      tokens.push({ text: line.slice(pos, best.index), scopes: activeScopes });
    }

    const matchedText = line.slice(best.index, best.index + best.len);
    if (best.isEnd) {
      if (matchedText) tokens.push({ text: matchedText, scopes: activeScopes });
      internal.stack.pop();
    } else {
      const nextScopes = best.scope ? [...activeScopes, best.scope] : activeScopes;
      if (best.captures && best.captures.length > 0) {
        emitCapturedTokens(line, best, nextScopes, tokens);
      } else if (matchedText) {
        tokens.push({ text: matchedText, scopes: nextScopes });
      }
      if (best.beginRule) internal.stack.push({ rule: best.beginRule, scope: best.scope });
    }
    pos = best.index + Math.max(1, best.len);
  }

  return { tokens: coalesceTokens(tokens), state: internal as unknown as HighlightState };
}

// plain:highlight-source: highlight multiple lines of plain source
/** Lines of ***plain, highlighted one after another - a block opened on one carried to the next. */
export function highlightLines(lines: string[]): Token[][] {
  let state: HighlightState | undefined;
  return lines.map((line) => {
    const res = highlightLine(line, state);
    state = res.state;
    return res.tokens;
  });
}

const SCOPE_ROLE_PREFIXES: Array<[string, PlainRole]> = [
  ["comment", "comment"],
  ["keyword", "keyword"],
  ["entity.name.function", "section"],
  ["entity.name.tag.id", "id"],
  ["entity.name.type", "module"],
  ["entity.name.module", "module"],
  ["entity.punctuation", "bullet"],
  ["punctuation", "bullet"],
  ["variable", "concept"],
  ["string.quoted.other.plain", "link"],
  ["string", "literal"],
];

// plain:highlight-source: map innermost recognised TextMate scope to its display role
/** A token's role: its innermost scope that has one. */
export function roleOf(scopes: string[]): PlainRole | undefined {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i]!;
    for (const [prefix, role] of SCOPE_ROLE_PREFIXES) {
      if (s === prefix || s.startsWith(`${prefix}.`)) return role;
    }
  }
  return undefined;
}
