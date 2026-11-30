import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { CodeMap } from "./map.ts";

/**
 * A TypeScript or JavaScript package's public interface, taken from its code without a model: each entry point its
 * package.json exports names, and what each entry exports by name - an extractor where a language has one, as the
 * Python helper is (python-interface.ts). It lists names, never what they do: the writers say that.
 */
export function typescriptInterface(map: CodeMap): string | undefined {
  if (!map.files.some((file) => file.path === "package.json")) return undefined;
  let manifest: { exports?: unknown; main?: string; module?: string; types?: string };
  try {
    manifest = JSON.parse(readFileSync(join(map.root, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  const entries = entryPoints(manifest).map(([subpath, target]) => [subpath, sourceOf(map, target)] as const).filter((entry): entry is readonly [string, string] => entry[1] !== undefined);
  if (entries.length === 0) return undefined;
  const lines = entries.map(([subpath, file]) => {
    const names = exportedNames(readFileSync(join(map.root, ...file.split("/")), "utf8"));
    return `- \`${subpath}\` (${file}): ${names.length > 0 ? names.map((name) => `\`${name}\``).join(", ") : "no named export"}`;
  });
  return `## Public TypeScript exports\n\nThe package's entry points, from its package.json, and the names each exports:\n\n${lines.join("\n")}`;
}

/** Each subpath the package exports, with the file a condition points at: its source where there is one. */
function entryPoints(manifest: { exports?: unknown; main?: string; module?: string; types?: string }): Array<[string, string]> {
  const pick = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (value === null || typeof value !== "object") return undefined;
    const conditions = value as Record<string, unknown>;
    // The source a clone runs, before what a build makes.
    for (const key of ["turri-source", "source", "types", "import", "default", "require"]) {
      const found = pick(conditions[key]);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const exports = manifest.exports;
  if (typeof exports === "string") return [[".", exports]];
  if (exports !== null && typeof exports === "object") {
    const map = exports as Record<string, unknown>;
    const subpaths = Object.keys(map).some((key) => key.startsWith(".")) ? Object.entries(map) : [[".", map] as [string, unknown]];
    return subpaths.flatMap(([subpath, value]) => {
      const target = pick(value);
      return target !== undefined && !subpath.endsWith("package.json") ? [[subpath, target] as [string, string]] : [];
    });
  }
  const main = manifest.module ?? manifest.main;
  return main !== undefined ? [[".", main]] : [];
}

/** The file of the codebase an entry points at: itself, or the source a build made it from. */
function sourceOf(map: CodeMap, target: string): string | undefined {
  const path = posix.normalize(target).replace(/^\.\//, "");
  const has = (candidate: string) => map.files.some((file) => file.path === candidate) && existsSync(join(map.root, ...candidate.split("/")));
  if (/\.(ts|tsx|mts|js|mjs)$/.test(path) && !path.endsWith(".d.ts") && has(path)) return path;
  const stem = path.replace(/^(dist|build|lib|out)\//, "src/").replace(/\.d\.ts$|\.(js|mjs|cjs)$/, "");
  return [".ts", ".tsx", ".mts", ".js", ".mjs"].map((extension) => `${stem}${extension}`).find(has);
}

/** The names a module exports: declarations, lists and re-exports, a type's name too. */
export function exportedNames(source: string): string[] {
  const names = new Set<string>();
  for (const match of source.matchAll(/^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(match[1]!);
  for (const match of source.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const part of match[1]!.split(",")) {
      const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/).at(-1)?.trim();
      if (name !== undefined && name !== "") names.add(name);
    }
  }
  return [...names].sort();
}
