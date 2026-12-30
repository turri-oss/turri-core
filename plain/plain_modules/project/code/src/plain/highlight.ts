// TextMate-based syntax highlighting for plain source lines.
import { readFileSync } from "node:fs";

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

interface RawRule {
  name?: string;
  match?: string;
  begin?: string;
  end?: string;
  include?: string;
  captures?: Record<string, { name?: string }>;
  patterns?: RawRule[];
}

interface RawGrammar {
  patterns?: RawRule[];
  repository?: Record<string, { patterns?: RawRule[] }>;
}

interface CompiledRule {
  kind: "match" | "begin";
  name?: string;
  regex: RegExp;
  endRegex?: RegExp;
  captures?: Map<number, string>;
  patterns?: CompiledRule[];
}

interface ActiveBlock {
  name?: string;
  endRegex: RegExp;
  patterns: CompiledRule[];
}

interface InternalHighlightState extends HighlightState {
  stack: ActiveBlock[];
}

interface MatchCandidate {
  kind: "end" | "match" | "begin";
  start: number;
  end: number;
  match: RegExpExecArray;
  rule?: CompiledRule;
}

function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "dg");
  } catch {
    return null;
  }
}

function compileCaptures(raw?: Record<string, { name?: string }>): Map<number, string> | undefined {
  if (!raw) return undefined;
  const map = new Map<number, string>();
  for (const [k, v] of Object.entries(raw)) {
    const idx = Number(k);
    if (Number.isInteger(idx) && v.name) map.set(idx, v.name);
  }
  return map.size > 0 ? map : undefined;
}

function compileSingleRule(raw: RawRule, repo: Record<string, { patterns?: RawRule[] }>, visited: Set<string>): CompiledRule[] {
  if (raw.include?.startsWith("#")) {
    const key = raw.include.slice(1);
    if (visited.has(key)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    return expandRules(repo[key]?.patterns, repo, nextVisited);
  }
  if (raw.begin && raw.end) {
    const regex = compileRegex(raw.begin);
    const endRegex = compileRegex(raw.end);
    if (!regex || !endRegex) return [];
    return [{ kind: "begin", name: raw.name, regex, endRegex, patterns: expandRules(raw.patterns, repo, visited) }];
  }
  if (raw.match) {
    const regex = compileRegex(raw.match);
    if (!regex) return [];
    return [{ kind: "match", name: raw.name, regex, captures: compileCaptures(raw.captures) }];
  }
  return [];
}

function expandRules(rawRules: RawRule[] | undefined, repo: Record<string, { patterns?: RawRule[] }>, visited: Set<string>): CompiledRule[] {
  if (!rawRules) return [];
  const compiled: CompiledRule[] = [];
  for (const raw of rawRules) {
    compiled.push(...compileSingleRule(raw, repo, visited));
  }
  return compiled;
}

function loadGrammar(): CompiledRule[] | null {
  try {
    const url = new URL("./plain.tmLanguage.json", import.meta.url);
    const raw = JSON.parse(readFileSync(url, "utf8")) as RawGrammar;
    return expandRules(raw.patterns, raw.repository ?? {}, new Set());
  } catch {
    return null;
  }
}

const ROOT_RULES = loadGrammar();

function findEarliestMatch(line: string, pos: number, stack: ActiveBlock[], rootRules: CompiledRule[]): MatchCandidate | null {
  let best: MatchCandidate | null = null;
  const top = stack[stack.length - 1];

  if (top) {
    top.endRegex.lastIndex = pos;
    const endMatch = top.endRegex.exec(line);
    if (endMatch) {
      best = { kind: "end", start: endMatch.index, end: endMatch.index + endMatch[0].length, match: endMatch };
    }
  }

  const rules = top ? top.patterns : rootRules;
  for (const rule of rules) {
    rule.regex.lastIndex = pos;
    const m = rule.regex.exec(line);
    if (!m) continue;
    if (!best || m.index < best.start) {
      best = { kind: rule.kind, start: m.index, end: m.index + m[0].length, match: m, rule };
    }
  }
  return best;
}

function pushToken(tokens: Token[], text: string, scopes: string[]): void {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.scopes.length === scopes.length && prev.scopes.every((s, i) => s === scopes[i])) {
    prev.text += text;
  } else {
    tokens.push({ text, scopes: [...scopes] });
  }
}

function emitCaptures(tokens: Token[], line: string, candidate: MatchCandidate, baseScopes: string[]): void {
  const rule = candidate.rule!;
  const outerScopes = rule.name ? [...baseScopes, rule.name] : baseScopes;
  const indices = candidate.match.indices;
  if (!rule.captures || !indices) {
    pushToken(tokens, line.slice(candidate.start, candidate.end), outerScopes);
    return;
  }

  const ranges: Array<{ start: number; end: number; scope: string }> = [];
  for (const [group, scope] of rule.captures) {
    const pair = indices[group];
    if (pair && pair[1] > pair[0]) {
      ranges.push({ start: pair[0], end: pair[1], scope });
    }
  }
  ranges.sort((a, b) => a.start - b.start);

  let cursor = candidate.start;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    if (range.start > cursor) {
      pushToken(tokens, line.slice(cursor, range.start), outerScopes);
    }
    pushToken(tokens, line.slice(range.start, range.end), [...outerScopes, range.scope]);
    cursor = range.end;
  }
  if (cursor < candidate.end) {
    pushToken(tokens, line.slice(cursor, candidate.end), outerScopes);
  }
}

function applyMatchCandidate(tokens: Token[], line: string, candidate: MatchCandidate, scopes: string[], stack: ActiveBlock[]): void {
  if (candidate.kind === "end") {
    pushToken(tokens, line.slice(candidate.start, candidate.end), scopes);
    stack.pop();
  } else if (candidate.kind === "begin") {
    const rule = candidate.rule!;
    stack.push({ name: rule.name, endRegex: rule.endRegex!, patterns: rule.patterns ?? [] });
    pushToken(tokens, line.slice(candidate.start, candidate.end), currentScopesOf(stack));
  } else {
    emitCaptures(tokens, line, candidate, scopes);
  }
}

function currentScopesOf(stack: ActiveBlock[]): string[] {
  const scopes: string[] = [];
  for (const block of stack) {
    if (block.name) scopes.push(block.name);
  }
  return scopes;
}

/**
 * One line of ***plain, highlighted: its tokens, and the state the next line starts from - the blocks
 * still open at its end.
 */
export function highlightLine(line: string, state?: HighlightState): { tokens: Token[]; state: HighlightState } {
  const stack: ActiveBlock[] = state ? [...(state as InternalHighlightState).stack] : [];
  if (!ROOT_RULES) {
    const tokens = line ? [{ text: line, scopes: [] }] : [];
    return { tokens, state: { __highlightState: true, stack } as HighlightState };
  }

  const tokens: Token[] = [];
  let pos = 0;

  while (pos < line.length) {
    const candidate = findEarliestMatch(line, pos, stack, ROOT_RULES);
    const scopes = currentScopesOf(stack);
    if (!candidate) {
      pushToken(tokens, line.slice(pos), scopes);
      break;
    }
    if (candidate.start > pos) {
      pushToken(tokens, line.slice(pos, candidate.start), scopes);
    }

    applyMatchCandidate(tokens, line, candidate, scopes, stack);

    if (candidate.end > pos) {
      pos = candidate.end;
    } else {
      pushToken(tokens, line.slice(pos, pos + 1), currentScopesOf(stack));
      pos += 1;
    }
  }

  return { tokens, state: { __highlightState: true, stack } as HighlightState };
}

/** Lines of ***plain, highlighted one after another - a block opened on one carried to the next. */
export function highlightLines(lines: string[]): Token[][] {
  let state: HighlightState | undefined;
  return lines.map((line) => {
    const res = highlightLine(line, state);
    state = res.state;
    return res.tokens;
  });
}

function matchesPrefix(scope: string, prefix: string): boolean {
  return scope === prefix || scope.startsWith(`${prefix}.`);
}

function scopeToRole(scope: string): PlainRole | undefined {
  if (matchesPrefix(scope, "comment")) return "comment";
  if (matchesPrefix(scope, "keyword")) return "keyword";
  if (matchesPrefix(scope, "entity.name.function")) return "section";
  if (matchesPrefix(scope, "entity.name.tag.id")) return "id";
  if (matchesPrefix(scope, "entity.name.type") || matchesPrefix(scope, "entity.name.module")) return "module";
  if (matchesPrefix(scope, "entity.punctuation") || matchesPrefix(scope, "punctuation")) return "bullet";
  if (matchesPrefix(scope, "variable")) return "concept";
  if (matchesPrefix(scope, "string.quoted.other.plain")) return "link";
  if (matchesPrefix(scope, "string")) return "literal";
  return undefined;
}

/** A token's role: its innermost scope that has one. */
export function roleOf(scopes: string[]): PlainRole | undefined {
  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    const role = scopeToRole(scopes[i]!);
    if (role !== undefined) return role;
  }
  return undefined;
}
