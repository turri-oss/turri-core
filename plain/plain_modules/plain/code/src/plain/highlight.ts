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
  patterns?: RawRule[];
  captures?: Record<string, { name?: string }>;
  beginCaptures?: Record<string, { name?: string }>;
  endCaptures?: Record<string, { name?: string }>;
}

interface RawGrammar {
  patterns?: RawRule[];
  repository?: Record<string, RawRule>;
}

interface CompiledRule {
  name?: string;
  match?: RegExp;
  begin?: RegExp;
  end?: RegExp;
  include?: string;
  patterns?: CompiledRule[];
  captures?: Record<string, string>;
  beginCaptures?: Record<string, string>;
  endCaptures?: Record<string, string>;
}

interface CompiledGrammar {
  patterns: CompiledRule[];
  repository: Record<string, CompiledRule>;
}

interface InternalState extends HighlightState {
  readonly stack: CompiledRule[];
}

interface MatchCandidate {
  kind: "end" | "match" | "begin";
  rule: CompiledRule;
  match: RegExpExecArray;
  index: number;
  end: number;
}

function compileRegex(pattern: string | undefined): RegExp | undefined {
  if (!pattern) return undefined;
  try {
    return new RegExp(pattern, "dg");
  } catch {
    return undefined;
  }
}

function compileCaptures(raw: Record<string, { name?: string }> | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val?.name) out[key] = val.name;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function compileRule(raw: RawRule): CompiledRule {
  return {
    name: raw.name,
    match: compileRegex(raw.match),
    begin: compileRegex(raw.begin),
    end: compileRegex(raw.end),
    include: raw.include,
    patterns: raw.patterns?.map(compileRule),
    captures: compileCaptures(raw.captures),
    beginCaptures: compileCaptures(raw.beginCaptures),
    endCaptures: compileCaptures(raw.endCaptures),
  };
}

let loadedGrammar: CompiledGrammar | null | undefined;

function getGrammar(): CompiledGrammar | null {
  if (loadedGrammar !== undefined) return loadedGrammar;
  try {
    const raw = JSON.parse(readFileSync(new URL("./plain.tmLanguage.json", import.meta.url), "utf8")) as RawGrammar;
    const repository: Record<string, CompiledRule> = {};
    for (const [key, rule] of Object.entries(raw.repository ?? {})) {
      repository[key] = compileRule(rule);
    }
    loadedGrammar = {
      patterns: (raw.patterns ?? []).map(compileRule),
      repository,
    };
  } catch {
    loadedGrammar = null;
  }
  return loadedGrammar;
}

function execAt(regex: RegExp, line: string, pos: number): RegExpExecArray | null {
  regex.lastIndex = pos;
  return regex.exec(line);
}

function considerMatch(best: MatchCandidate | null, candidate: MatchCandidate): MatchCandidate {
  if (!best) return candidate;
  if (candidate.index < best.index) return candidate;
  if (candidate.index === best.index && candidate.kind === "end" && best.kind !== "end") return candidate;
  return best;
}

interface RuleSearch {
  grammar: CompiledGrammar;
  line: string;
  pos: number;
  visited: Set<string>;
}

function matchSingleRule(rule: CompiledRule, search: RuleSearch, best: MatchCandidate | null): MatchCandidate | null {
  if (rule.include) {
    if (!rule.include.startsWith("#")) return best;
    const key = rule.include.slice(1);
    const target = search.visited.has(key) ? undefined : search.grammar.repository[key];
    if (!target) return best;
    search.visited.add(key);
    return findBestInRules(target.patterns ?? [target], search, best);
  }
  const regex = rule.match ?? rule.begin;
  const match = regex ? execAt(regex, search.line, search.pos) : null;
  if (!match) return best;
  const kind = rule.match ? "match" : "begin";
  return considerMatch(best, { kind, rule, match, index: match.index, end: match.index + match[0].length });
}

function findBestInRules(rules: CompiledRule[], search: RuleSearch, best: MatchCandidate | null): MatchCandidate | null {
  let currentBest = best;
  for (const rule of rules) {
    currentBest = matchSingleRule(rule, search, currentBest);
  }
  return currentBest;
}

function findNextMatch(stack: CompiledRule[], grammar: CompiledGrammar, line: string, pos: number): MatchCandidate | null {
  let best: MatchCandidate | null = null;
  const top = stack[stack.length - 1];
  if (top?.end) {
    const endMatch = execAt(top.end, line, pos);
    if (endMatch) {
      best = { kind: "end", rule: top, match: endMatch, index: endMatch.index, end: endMatch.index + endMatch[0].length };
    }
  }
  const activeRules = top ? (top.patterns ?? []) : grammar.patterns;
  return findBestInRules(activeRules, { grammar, line, pos, visited: new Set() }, best);
}

function pushToken(tokens: Token[], text: string, scopes: string[]): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.scopes.length === scopes.length && last.scopes.every((s, i) => s === scopes[i])) {
    last.text += text;
    return;
  }
  tokens.push({ text, scopes: [...scopes] });
}

function emitCaptures(tokens: Token[], line: string, match: RegExpExecArray, captures: Record<string, string> | undefined, baseScopes: string[]): void {
  const start = match.index;
  const end = start + match[0].length;
  const indices = match.indices;
  if (!captures || !indices) {
    pushToken(tokens, line.slice(start, end), baseScopes);
    return;
  }

  const spans: Array<{ start: number; end: number; scope: string }> = [];
  for (const [groupKey, scope] of Object.entries(captures)) {
    const groupIdx = Number(groupKey);
    const range = indices[groupIdx];
    if (!range || range[0] >= range[1]) continue;
    spans.push({ start: range[0], end: range[1], scope });
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);

  let cursor = start;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) pushToken(tokens, line.slice(cursor, span.start), baseScopes);
    pushToken(tokens, line.slice(span.start, span.end), [...baseScopes, span.scope]);
    cursor = span.end;
  }
  if (cursor < end) pushToken(tokens, line.slice(cursor, end), baseScopes);
}

function scopesOf(stack: CompiledRule[]): string[] {
  const out: string[] = [];
  for (const rule of stack) {
    if (rule.name) out.push(rule.name);
  }
  return out;
}

const EMPTY_STATE: InternalState = { __highlightState: true, stack: [] };

// :Plain: func-id: highlight-source
/**
 * One line of ***plain, highlighted: its tokens, and the state the next line starts from - the blocks
 * still open at its end.
 */
export function highlightLine(line: string, state?: HighlightState): { tokens: Token[]; state: HighlightState } {
  const grammar = getGrammar();
  const stack = state ? [...(state as InternalState).stack] : [];
  if (!grammar) {
    return { tokens: line ? [{ text: line, scopes: [] }] : [], state: { __highlightState: true, stack } as InternalState };
  }

  const tokens: Token[] = [];
  let pos = 0;

  while (pos < line.length) {
    const best = findNextMatch(stack, grammar, line, pos);
    if (!best) {
      pushToken(tokens, line.slice(pos), scopesOf(stack));
      break;
    }
    if (best.index > pos) pushToken(tokens, line.slice(pos, best.index), scopesOf(stack));

    if (best.kind === "end") {
      emitCaptures(tokens, line, best.match, best.rule.endCaptures ?? best.rule.captures, scopesOf(stack));
      stack.pop();
    } else if (best.kind === "begin") {
      stack.push(best.rule);
      emitCaptures(tokens, line, best.match, best.rule.beginCaptures ?? best.rule.captures, scopesOf(stack));
    } else {
      const ruleScopes = best.rule.name ? [...scopesOf(stack), best.rule.name] : scopesOf(stack);
      emitCaptures(tokens, line, best.match, best.rule.captures, ruleScopes);
    }

    pos = best.end > pos ? best.end : pos + 1;
  }

  return { tokens, state: { __highlightState: true, stack } as InternalState };
}

// :Plain: func-id: highlight-source
/** Lines of ***plain, highlighted one after another - a block opened on one carried to the next. */
export function highlightLines(lines: string[]): Token[][] {
  let state: HighlightState = EMPTY_STATE;
  const result: Token[][] = [];
  for (const line of lines) {
    const highlighted = highlightLine(line, state);
    result.push(highlighted.tokens);
    state = highlighted.state;
  }
  return result;
}

function matchesPrefix(scope: string, prefix: string): boolean {
  return scope === prefix || scope.startsWith(`${prefix}.`);
}

function roleForScope(scope: string): PlainRole | undefined {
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

// :Plain: func-id: highlight-source
/** A token's role: its innermost scope that has one. */
export function roleOf(scopes: string[]): PlainRole | undefined {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const role = roleForScope(scopes[i]!);
    if (role !== undefined) return role;
  }
  return undefined;
}
