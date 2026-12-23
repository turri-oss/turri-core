/**
 * LiquidJS template expansion with custom filters for plain sources.
 * Implements `plain:expand-source`.
 */

import crypto from "node:crypto";
import { Liquid } from "liquidjs";
import { InvalidLiquidVariableName, PlainSyntaxError } from "./errors.ts";

export type LoadTemplateSource = (name: string) => string | null;

export interface PlainLiquidOptions {
  loadTemplateSource: LoadTemplateSource;
  codeVariables?: Record<string, Record<string, string>>;
  strictVariables?: boolean;
}

const VALID_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function indentAfterFirstLine(text: string, indent: string): string {
  if (!indent) return text;
  const lines = text.split("\n");
  if (lines.length <= 1) return text;
  return lines.map((line, idx) => (idx === 0 || line === "" ? line : indent + line)).join("\n");
}

function parseIncludeArgs(args: string): { templateName: string; params: Map<string, string> } {
  const nameMatch = /^(['"])([^'"]+)\1(.*)$/.exec(args.trim());
  if (!nameMatch) {
    throw new PlainSyntaxError(`Plain syntax error: Invalid include tag: ${args}`);
  }
  const templateName = nameMatch[2]!;
  const rest = (nameMatch[3] ?? "").trim();
  const params = new Map<string, string>();
  if (rest) {
    const cleanRest = rest.startsWith(",") ? rest.slice(1).trim() : rest;
    const pairRe = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(['"])((?:\\.|(?!\2).)*)\2/g;
    let consumed = 0;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(cleanRest)) !== null) {
      params.set(m[1]!, m[3]!.replace(/\\(.)/g, "$1"));
      consumed = pairRe.lastIndex;
    }
    if (cleanRest.slice(consumed).replace(/[\s,]/g, "").length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: Invalid include arguments: ${rest}`);
    }
  }
  return { templateName, params };
}

// plain:expand-source: create a configured LiquidJS environment for plain source expansion
export function createEnvironment(options: PlainLiquidOptions): Liquid {
  const { loadTemplateSource, codeVariables, strictVariables = true } = options;

  const env = new Liquid({
    strictVariables,
    strictFilters: true,
    ownPropertyOnly: true,
    relativeReference: false,
    fs: {
      readFileSync(file: string): string {
        const loaded = loadTemplateSource(file);
        if (loaded === null) throw new Error(`Template '${file}' not found`);
        return loaded;
      },
      async readFile(file: string): Promise<string> {
        return this.readFileSync(file);
      },
      existsSync(file: string): boolean {
        return loadTemplateSource(file) !== null;
      },
      async exists(file: string): Promise<boolean> {
        return this.existsSync(file);
      },
      resolve(_root: string, file: string): string {
        return file;
      },
      sep: "/",
    },
  });

  let includeDepth = 0;
  const firstIncludeArgNames: string[] = [];

  env.registerTag("include", {
    parse(tagToken) {
      const parsed = parseIncludeArgs(tagToken.args);
      this.templateName = parsed.templateName;
      this.params = parsed.params;
    },
    *render() {
      const name = this.templateName as string;
      const params = this.params as Map<string, string>;
      const scopeObj = Object.fromEntries(params.entries());
      const firstArgName = params.keys().next().value ?? "";
      const rawTemplate = loadTemplateSource(name);
      if (rawTemplate === null) throw new Error(`Template '${name}' not found`);
      includeDepth++;
      firstIncludeArgNames.push(firstArgName);
      try {
        return env.parseAndRenderSync(rawTemplate, scopeObj).replace(/[ \t\r\n]+$/, "");
      } finally {
        firstIncludeArgNames.pop();
        includeDepth--;
      }
    },
  });

  env.registerFilter("prohibited_chars", (value: unknown, chars: unknown) => {
    if (includeDepth <= 0) {
      throw new PlainSyntaxError("Plain syntax error: `prohibited_chars` filter can only be used inside an include.");
    }
    const str = String(value ?? "");
    for (const ch of String(chars ?? "")) {
      if (str.includes(ch)) throw new PlainSyntaxError(`Plain syntax error: Prohibited character '${ch}' in value '${str}'.`);
    }
    return str;
  });

  env.registerFilter("code_variable", (value: unknown, varName?: unknown) => {
    if (includeDepth <= 0) {
      throw new PlainSyntaxError("Plain syntax error: `code_variable` filter can only be used inside an include.");
    }
    const explicit = varName !== undefined && varName !== null ? String(varName).trim() : "";
    const name = explicit || (firstIncludeArgNames[firstIncludeArgNames.length - 1] ?? "");
    if (!name || !VALID_VAR_NAME_RE.test(name)) throw new InvalidLiquidVariableName(`Invalid Liquid variable name: '${name}'`);
    if (!codeVariables) {
      return String(value ?? "");
    }
    const marker = crypto.randomBytes(16).toString("hex");
    codeVariables["__pending__"] ??= {};
    codeVariables["__pending__"][marker] = `${name}\0${String(value ?? "")}`;
    return marker;
  });

  return env;
}

function preprocessCommentIncludes(source: string): { text: string; placeholders: Map<string, string> } {
  const placeholders = new Map<string, string>();
  const lines = source.split("\n");
  const out = lines.map((line) => {
    if (/^\s*>/.test(line)) {
      return line.replace(/\{%-?\s*include\s+(['"])([^'"]+)\1[^%]*-?%\}/g, (full) => {
        const key = `__COMMENT_INCLUDE_${placeholders.size}__`;
        placeholders.set(key, full);
        return key;
      });
    }
    return line;
  });
  return { text: out.join("\n"), placeholders };
}

function restoreCommentIncludes(text: string, placeholders: Map<string, string>): string {
  let result = text;
  for (const [key, original] of placeholders.entries()) {
    result = result.replace(key, original);
  }
  return result;
}

function preserveIncludeIndentation(source: string, env: Liquid): string {
  const placeholders = new Map<string, string>();
  const lines = source.split("\n");
  const replaced = lines
    .map((line) => {
      const m = /^([ \t]*)(\{%-?\s*include\s+[\s\S]*?-?%\})([ \t]*)$/.exec(line);
      if (!m) return line;
      const key = `__INCLUDE_INDENT_${placeholders.size}__`;
      const rendered = env.parseAndRenderSync(m[2]!, {});
      placeholders.set(key, m[1]! + indentAfterFirstLine(rendered, m[1]!) + m[3]!);
      return key;
    })
    .join("\n");
  let result = env.parseAndRenderSync(replaced, {});
  for (const [key, val] of placeholders.entries()) {
    result = result.replace(key, val);
  }
  return result;
}

// plain:expand-source: render plain source using loaded templates and restore code_variable markers
export function renderPlainSource(plainSource: string, loadedTemplates: Record<string, string>, codeVariables: Record<string, Record<string, string>>): string {
  const { text: preprocessed, placeholders } = preprocessCommentIncludes(plainSource);
  const env = createEnvironment({
    loadTemplateSource: (name) => (name in loadedTemplates ? loadedTemplates[name]! : null),
    codeVariables,
    strictVariables: true,
  });

  const rendered = preserveIncludeIndentation(preprocessed, env);
  let result = restoreCommentIncludes(rendered, placeholders);

  // Restore any pending code_variable markers to {{ name }}
  const pending = codeVariables["__pending__"];
  if (pending) {
    const resolved: Record<string, string> = {};
    for (const [marker, encoded] of Object.entries(pending)) {
      const sepIdx = encoded.indexOf("\0");
      const name = encoded.slice(0, sepIdx);
      const val = encoded.slice(sepIdx + 1);
      result = result.split(marker).join(`{{ ${name} }}`);
      codeVariables[marker] = { [name]: val };
      resolved[name] = val;
    }
    delete codeVariables["__pending__"];
    if (Object.keys(resolved).length > 0) {
      codeVariables["__all__"] = resolved;
    }
  }

  return result;
}
