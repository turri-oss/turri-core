// Liquid template environment with isolated include tags and plain custom filters.
import { randomBytes } from "node:crypto";
import { Context, Liquid, Tag, type TagToken, type TopLevelToken } from "liquidjs";
import { InvalidLiquidVariableName, PlainSyntaxError } from "./errors.ts";

export type LoadTemplateSource = (name: string) => string | null;

export interface PlainLiquidOptions {
  loadTemplateSource: LoadTemplateSource;
  codeVariables?: Record<string, Record<string, string>>;
  strictVariables?: boolean;
}

const INCLUDE_NAME = /^\s*(["'])(.*?)\1/;
const NEXT_NAMED_ARG = /^\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(["'])(.*?)\2/;

interface ParsedIncludeArgs {
  name: string;
  variables: Record<string, string>;
}

function parseIncludeArgs(rawArgs: string): ParsedIncludeArgs {
  const nameMatch = INCLUDE_NAME.exec(rawArgs);
  if (!nameMatch) {
    throw new PlainSyntaxError(`Invalid include tag arguments: ${rawArgs}`);
  }
  const name = nameMatch[2]!;
  let rest = rawArgs.slice(nameMatch[0].length);
  const variables: Record<string, string> = {};

  while (rest.trim().length > 0) {
    const argMatch = NEXT_NAMED_ARG.exec(rest);
    if (!argMatch) {
      throw new PlainSyntaxError(`Invalid include tag arguments: ${rawArgs}`);
    }
    variables[argMatch[1]!] = argMatch[3]!;
    rest = rest.slice(argMatch[0].length);
  }
  return { name, variables };
}

function linePrefixBefore(token: TagToken): string {
  const input = token.input ?? "";
  const begin = token.begin ?? 0;
  const lineStart = input.lastIndexOf("\n", begin - 1) + 1;
  return input.slice(lineStart, begin);
}

function indentSubsequentLines(text: string, indent: string): string {
  if (!indent) return text;
  const lines = text.split("\n");
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]!.length > 0) lines[i] = `${indent}${lines[i]}`;
  }
  return lines.join("\n");
}

function unwrapPlainLiquidError(error: unknown): PlainSyntaxError | InvalidLiquidVariableName | null {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current && typeof current === "object" && !seen.has(current)) {
    if (current instanceof InvalidLiquidVariableName || current instanceof PlainSyntaxError) {
      return current;
    }
    seen.add(current);
    const record = current as { originalError?: unknown; cause?: unknown };
    current = record.originalError ?? record.cause;
  }
  return null;
}

function registerPlainFilters(engine: Liquid, includeScopeStack: Array<Record<string, string>>, codeVariables?: Record<string, Record<string, string>>): void {
  engine.registerFilter("code_variable", (value: unknown) => {
    const currentScope = includeScopeStack.at(-1);
    const firstArg = currentScope ? Object.keys(currentScope)[0] : undefined;
    if (!firstArg) {
      throw new PlainSyntaxError("Invalid use of code_variable filter!");
    }
    const text = String(value ?? "");
    if (!codeVariables) return text;
    const marker = randomBytes(16).toString("hex");
    codeVariables[marker] = { [firstArg]: text };
    return marker;
  });

  engine.registerFilter("prohibited_chars", (value: unknown, chars: unknown) => {
    const currentScope = includeScopeStack.at(-1);
    const firstArg = currentScope ? Object.keys(currentScope)[0] : undefined;
    if (!firstArg) {
      throw new PlainSyntaxError("Invalid use of prohibited_chars filter!");
    }
    const text = String(value ?? "");
    const prohibited = String(chars ?? "");
    for (const char of prohibited) {
      if (text.includes(char)) {
        throw new InvalidLiquidVariableName(`'${char}' is not a valid character for variable '${firstArg}' (value: '${text}').`);
      }
    }
    return text;
  });
}

export function createEnvironment(options: PlainLiquidOptions): Liquid {
  const strictVariables = options.strictVariables ?? false;
  const engine = new Liquid({ strictVariables });
  const includeScopeStack: Array<Record<string, string>> = [];

  class IncludeTag extends Tag {
    private readonly rawArgs: string;
    private readonly tagToken: TagToken;

    constructor(tagToken: TagToken, remainTokens: TopLevelToken[], liquid: Liquid) {
      super(tagToken, remainTokens, liquid);
      this.rawArgs = tagToken.args.trim();
      this.tagToken = tagToken;
    }

    override render(): string {
      const { name, variables } = parseIncludeArgs(this.rawArgs);
      const beforeTag = linePrefixBefore(this.tagToken);
      if (/^\s*>/.test(beforeTag)) {
        return `{% include '${name}' %}`;
      }

      const source = options.loadTemplateSource(name);
      if (source === null) {
        throw new PlainSyntaxError(`Template not found: ${name}`);
      }

      const indent = beforeTag.match(/^[ \t]*/)?.[0] ?? "";
      includeScopeStack.push(variables);
      try {
        const templates = engine.parse(source);
        const isolatedContext = new Context(variables, engine.options, { sync: true });
        const rendered = engine.renderSync(templates, isolatedContext);
        const trimmed = String(rendered).replace(/\s+$/, "");
        return indentSubsequentLines(trimmed, indent);
      } finally {
        includeScopeStack.pop();
      }
    }
  }

  engine.registerTag("include", IncludeTag);
  registerPlainFilters(engine, includeScopeStack, options.codeVariables);
  return engine;
}

export function renderPlainSource(plainSource: string, loadedTemplates: Record<string, string>, codeVariables: Record<string, Record<string, string>>): string {
  const engine = createEnvironment({
    loadTemplateSource: (name) => (Object.prototype.hasOwnProperty.call(loadedTemplates, name) ? loadedTemplates[name]! : null),
    codeVariables,
    strictVariables: true,
  });

  try {
    return engine.parseAndRenderSync(plainSource, {});
  } catch (error) {
    const plainError = unwrapPlainLiquidError(error);
    if (plainError) throw plainError;
    throw error;
  }
}
