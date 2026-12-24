import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { PlainSyntaxError } from "./errors.ts";
import { addReads, isFile } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import { getRawText, traverse, type AnyNode, type LinkedResource } from "./markdown.ts";
import { LIST_SECTION_HEADINGS } from "./memento.ts";
import { functionalitiesOf, sectionOf, type ParsedPlainSource } from "./sections.ts";

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
let linkedCollector: string[] | undefined;

// :Plain: func-id: track-links
export function hasScheme(target: string): boolean {
  return URI_SCHEME.test(target);
}

// :Plain: func-id: track-links
export function resolveLinkedResource(dirs: string[], target: string): string | null {
  for (const dir of dirs) {
    const candidate = resolve(dir, target);
    linkedCollector?.push(candidate);
    try {
      const st = statSync(candidate);
      const kind = st.isFile() ? "file" : st.isDirectory() ? "dir" : "other";
      addReads(undefined, new Map([[`kind\0${candidate}`, kind]]));
      return candidate;
    } catch {
      addReads(undefined, new Map([[`kind\0${candidate}`, "missing"]]));
    }
  }
  return null;
}

// :Plain: func-id: track-links
export function parseNoting<T>(run: () => T): { parsed?: T; error?: unknown; linked: string[] } {
  const prev = linkedCollector;
  const linked: string[] = [];
  linkedCollector = linked;
  try {
    const parsed = run();
    return { parsed, linked };
  } catch (error) {
    return { error, linked };
  } finally {
    linkedCollector = prev;
    if (prev) prev.push(...linked);
  }
}

// :Plain: func-id: track-links
export function linksIn(section: AnyNode): Array<{ text: string; target: string; node: AnyNode }> {
  return traverse(section, "link").map((node) => {
    const firstChild = node.children?.[0];
    const text = firstChild ? getRawText(firstChild) : "";
    return { text, target: String(node.url ?? ""), node };
  });
}

function validateLinkNode(link: AnyNode, dirs: string[], where: string): LinkedResource {
  const target = String(link.url ?? "");
  if (!link.children || link.children.length !== 1 || !getRawText(link.children[0]!).trim()) {
    throw new PlainSyntaxError(`Plain syntax error: Link${where} must have text specified (link: ${target}).`);
  }
  const text = getRawText(link.children[0]!);
  if (hasScheme(target) || isAbsolute(target)) {
    throw new PlainSyntaxError(`Plain syntax error: Only relative links are allowed${where} (text: ${text}, target: ${target}).`);
  }
  if (target.toLowerCase().endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
    throw new PlainSyntaxError(
      `Referenced resource '${target}'${where} is a .plain file. ` +
        "Referencing .plain files through Linked Resources is not supported. " +
        "Please list the module under `imports:` to include definitions or implementation/test requirements from another module.",
    );
  }
  const resolved = resolveLinkedResource(dirs, target);
  if (resolved === null) {
    const searched = dirs.map((dir, index) => `  ${index + 1}. ${dir}`).join("\n");
    throw new PlainSyntaxError(
      `Plain syntax error: Link ${target}${where} does not exist. ` +
        `Linked resources are looked up relative to the following directories (highest to lowest precedence):\n${searched}`,
    );
  }
  if (!isFile(resolved)) {
    throw new PlainSyntaxError(`Plain syntax error: Link ${target}${where} must be a file (resolved to ${resolved}).`);
  }
  return { text, target };
}

// :Plain: defaults: dirs=[], where=""; func-id: track-links
export function findLinkedResources(nodes: AnyNode[], dirs: string[] = [], where = ""): LinkedResource[] {
  const found: LinkedResource[] = [];
  for (const node of nodes) {
    for (const link of traverse(node, "link")) {
      found.push(validateLinkNode(link, dirs, where));
    }
  }
  return found;
}

// :Plain: defaults: dirs=[]; func-id: track-links
export function checkSectionForLinkedResources(section: AnyNode, dirs: string[] = []): void {
  for (const item of section.children ?? []) {
    const resources = findLinkedResources([item], dirs);
    if (resources.length > 0) item.linked_resources = resources;
  }
}

// :Plain: defaults: dirs=[]; func-id: track-links
export function checkForLinkedResources(plainSource: ParsedPlainSource, dirs: string[] = []): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    const sec = sectionOf(plainSource, heading);
    if (sec) checkSectionForLinkedResources(sec as unknown as AnyNode, dirs);
  }
  for (const func of functionalitiesOf(plainSource)) {
    func.linkedResources = findLinkedResources(func.body, dirs);
  }
}
