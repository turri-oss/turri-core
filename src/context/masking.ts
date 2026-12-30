// Secret masking for text, streams and agent tool results.
// func-id: [mask-secrets, mask-tool-output]

import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

const MIN_SECRET_LENGTH = 4;
const secrets = new Map<string, string>();
let sortedForms: Array<[string, string]> | undefined;
let longestFormLength = 0;

function orderedForms(): Array<[string, string]> {
  if (sortedForms === undefined) {
    sortedForms = Array.from(secrets.entries()).sort((a, b) => b[0].length - a[0].length);
  }
  return sortedForms;
}

/** Mask these values, by name, from now on. */
export function registerSecrets(values: Record<string, string>): void {
  let changed = false;
  for (const [name, value] of Object.entries(values)) {
    if (value.length < MIN_SECRET_LENGTH) continue;
    const encoded = encodeURIComponent(value);
    const plusEncoded = encoded.replace(/%20/g, "+");
    for (const form of [value, encoded, plusEncoded]) {
      secrets.set(form, name);
      if (form.length > longestFormLength) longestFormLength = form.length;
      changed = true;
    }
  }
  if (changed) sortedForms = undefined;
}

/** For tests: mask nothing. */
export function forgetSecretsForTests(): void {
  secrets.clear();
  sortedForms = undefined;
  longestFormLength = 0;
}

/** `text` with every registered value replaced by its name. */
export function maskSecrets(text: string): string {
  if (secrets.size === 0) return text;
  let masked = text;
  for (const [form, name] of orderedForms()) {
    if (masked.includes(form)) {
      masked = masked.replaceAll(form, `[${name}]`);
    }
  }
  return masked;
}

/**
 * A stream that masks what passes through it before `onData` sees it: the end of each chunk is held back - as long as
 * the longest value, less one - until the next shows whether a value runs across them. `end` lets the rest out.
 */
export function maskingStream(onData: (data: Buffer) => void): {
  write(data: Buffer): void;
  end(): void;
} {
  let pending = "";
  return {
    write(data: Buffer): void {
      if (secrets.size === 0 && pending.length === 0) {
        onData(data);
        return;
      }
      const masked = maskSecrets(pending + data.toString("utf8"));
      const hold = Math.max(0, longestFormLength - 1);
      const cut = Math.max(0, masked.length - hold);
      const prefix = masked.slice(0, cut);
      pending = masked.slice(cut);
      if (prefix.length > 0) {
        onData(Buffer.from(prefix, "utf8"));
      }
    },
    end(): void {
      if (pending.length === 0) return;
      const tail = maskSecrets(pending);
      pending = "";
      if (tail.length > 0) {
        onData(Buffer.from(tail, "utf8"));
      }
    },
  };
}

function maskResult<R>(result: R): R {
  if (secrets.size === 0) return result;
  if (result === null || typeof result !== "object") return result;
  const candidate = result as { content?: unknown };
  if (!Array.isArray(candidate.content)) return result;
  const content = candidate.content.map((part: unknown) => {
    if (part !== null && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string") {
      return { ...part, text: maskSecrets((part as { text: string }).text) };
    }
    return part;
  });
  return { ...result, content };
}

type AnyTool = ToolDefinition<any, any, any>;

/** The tools, each result they return - and each error they throw, a refusal - masked before the agent sees it. */
export function maskToolResults<T extends AnyTool>(tools: T[]): T[] {
  return tools.map((tool) => ({
    ...tool,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const wrappedUpdate = onUpdate
        ? (partial: Parameters<typeof onUpdate>[0]) => {
            onUpdate(maskResult(partial));
          }
        : undefined;
      try {
        return maskResult(await tool.execute(toolCallId, params, signal, wrappedUpdate, ctx));
      } catch (err) {
        if (err instanceof Error) {
          err.message = maskSecrets(err.message);
        }
        throw err;
      }
    },
  }));
}
