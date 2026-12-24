import { randomBytes } from "node:crypto";
import { Liquid, type TagToken, type TopLevelToken } from "liquidjs";
import { InvalidLiquidVariableName, PlainSyntaxError } from "./errors.ts";

export type LoadTemplateSource = (name: string) => string | null;

export interface PlainLiquidOptions {
  loadTemplateSource: LoadTemplateSource;
  codeVariables?: Record<string, Record<string, string>>;
  strictVariables?: boolean;
}

const INCLUDE_NAME = /^\s*(["'])(.*?)\1/;
const NAMED_ARGUMENTS = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(["'])(.*?)\2/g;

function parseIncludeArgs(args: string): { name: string; scope: Record<string, string> } {
  const nameMatch = INCLUDE_NAME.exec(args);
  if (!nameMatch) throw new PlainSyntaxError(`Invalid include tag arguments: ${args}`);
  const name = nameMatch[2]!;
  const rest = args.slice(nameMatch[0].length);
  const scope: Record<string, string> = {};
  let cursor = 0;

  NAMED_ARGUMENTS.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NAMED_ARGUMENTS.exec(rest)) !== null) {
    const gap = rest.slice(cursor, match.index);
    if (!/^[\s,]*$/.test(gap)) throw new PlainSyntaxError(`Invalid include tag arguments: ${args}`);
    scope[match[1]!] = match[3]!;
    cursor = match.index + match[0].length;
  }
  if (!/^[\s,]*$/.test(rest.slice(cursor))) {
    throw new PlainSyntaxError(`Invalid include tag arguments: ${args}`);
  }
  return { name, scope };
}

function isCommentedInclude(input: string, begin: number): boolean {
  const lineStart = input.lastIndexOf("\n", begin - 1) + 1;
  return input.slice(lineStart, begin).trimStart().startsWith(">");
}

function lineIndentAt(input: string, begin: number): string {
  const lineStart = input.lastIndexOf("\n", begin - 1) + 1;
  const match = /^[ \t]*/.exec(input.slice(lineStart, begin));
  return match ? match[0] : "";
}

function currentIncludeVariableName(includeScopes: Array<Record<string, string>>, errorMessage: string): string {
  if (includeScopes.length === 0) throw new PlainSyntaxError(errorMessage);
  const scope = includeScopes[includeScopes.length - 1]!;
  const keys = Object.keys(scope);
  if (keys.length === 0) throw new PlainSyntaxError(errorMessage);
  return keys[0]!;
}

// :Plain: func-id: expand-source
export function createEnvironment(options: PlainLiquidOptions): Liquid {
  const { loadTemplateSource, codeVariables, strictVariables = true } = options;
  const includeScopes: Array<Record<string, string>> = [];
  const engine = new Liquid({ strictVariables });

  engine.registerTag("include", {
    parse(tagToken: TagToken, _remainTokens: TopLevelToken[]) {
      this.rawArgs = tagToken.args;
      this.tokenBegin = tagToken.begin;
      this.tokenInput = tagToken.input;
    },
    render() {
      const args = this.rawArgs as string;
      const begin = this.tokenBegin as number;
      const input = this.tokenInput as string;
      const { name, scope } = parseIncludeArgs(args);

      if (isCommentedInclude(input, begin)) {
        return `{% include '${name}' %}`;
      }

      const source = loadTemplateSource(name);
      if (source === null) {
        throw new PlainSyntaxError(`Template not found: ${name}`);
      }

      includeScopes.push(scope);
      let rendered: string;
      try {
        rendered = engine.parseAndRenderSync(source, scope) as string;
      } finally {
        includeScopes.pop();
      }
      rendered = rendered.replace(/\s+$/, "");
      const indent = lineIndentAt(input, begin);
      return indent ? rendered.replace(/\n/g, `\n${indent}`) : rendered;
    },
  });

  engine.registerFilter("code_variable", (value: unknown) => {
    const variableName = currentIncludeVariableName(includeScopes, "Invalid use of code_variable filter!");
    const text = String(value);
    if (!codeVariables) return text;
    const marker = randomBytes(16).toString("hex");
    codeVariables[marker] = { [variableName]: text };
    return marker;
  });

  engine.registerFilter("prohibited_chars", (value: unknown, prohibited: unknown) => {
    const variableName = currentIncludeVariableName(includeScopes, "Invalid use of prohibited_chars filter!");
    const text = String(value);
    for (const char of String(prohibited ?? "")) {
      if (text.includes(char)) {
        throw new InvalidLiquidVariableName(`'${char}' is not a valid character for variable '${variableName}' (value: '${text}').`);
      }
    }
    return text;
  });

  return engine;
}

function unwrapError(error: unknown): unknown {
  let current = error;
  while (current && typeof current === "object" && "originalError" in current && current.originalError) {
    current = current.originalError;
  }
  return current;
}

// :Plain: func-id: expand-source
export function renderPlainSource(plainSource: string, loadedTemplates: Record<string, string>, codeVariables: Record<string, Record<string, string>>): string {
  const engine = createEnvironment({
    loadTemplateSource: (name) => loadedTemplates[name] ?? null,
    codeVariables,
    strictVariables: true,
  });
  try {
    return engine.parseAndRenderSync(plainSource) as string;
  } catch (error) {
    const cause = unwrapError(error);
    if (cause instanceof InvalidLiquidVariableName || cause instanceof PlainSyntaxError) throw cause;
    throw error;
  }
}
