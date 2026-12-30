// Linked resource validation, resolution and noting during parsing.
import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { PlainSyntaxError } from "./errors.ts";
import { isFile } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import { getRawText, traverse, type AnyNode, type LinkedResource } from "./markdown.ts";
import { FUNCTIONAL_REQUIREMENTS } from "./memento.ts";
import { functionalitiesOf, sectionOf, type ParsedPlainSource } from "./sections.ts";

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

let activeLinkedCollector: string[] | undefined;

export function hasScheme(target: string): boolean {
  return URI_SCHEME.test(target);
}

function recordExistsProbe(candidate: string): "file" | "dir" | "missing" {
  // Using isFile records FOUND / "dir" / MISSING into active noteReads!
  if (isFile(candidate)) return "file";
  try {
    if (existsSync(candidate) && !statSync(candidate).isFile()) return "dir";
  } catch {
    return "missing";
  }
  return "missing";
}

export function resolveLinkedResource(dirs: string[], target: string): string | null {
  for (const dir of dirs) {
    const candidate = resolve(dir, target);
    const kind = recordExistsProbe(candidate);
    if (activeLinkedCollector) activeLinkedCollector.push(candidate);
    if (kind !== "missing") return candidate;
  }
  return null;
}

export function parseNoting<T>(run: () => T): { parsed?: T; error?: unknown; linked: string[] } {
  const previous = activeLinkedCollector;
  const linked: string[] = [];
  activeLinkedCollector = linked;
  try {
    const parsed = run();
    return { parsed, linked };
  } catch (error) {
    return { error, linked };
  } finally {
    activeLinkedCollector = previous;
    if (previous) {
      for (const item of linked) previous.push(item);
    }
  }
}

export function linksIn(section: AnyNode): Array<{ text: string; target: string; node: AnyNode }> {
  return traverse(section, "link").map((node) => ({
    text: getRawText(node),
    target: typeof node.url === "string" ? node.url : "",
    node,
  }));
}

function validateLinkNode(link: AnyNode, dirs: string[], where: string): LinkedResource {
  const target = typeof link.url === "string" ? link.url : "";
  const children = link.children ?? [];
  const text = children.length === 1 ? getRawText(children[0]!) : "";

  if (children.length !== 1 || text.trim() === "") {
    throw new PlainSyntaxError(`Plain syntax error: Link${where} must have text specified (link: ${target}).`);
  }
  if (hasScheme(target) || isAbsolute(target)) {
    throw new PlainSyntaxError(`Plain syntax error: Only relative links are allowed${where} (text: ${text}, target: ${target}).`);
  }
  if (target.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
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

  let isRegularFile = false;
  try {
    isRegularFile = statSync(resolved).isFile();
  } catch {
    isRegularFile = false;
  }
  if (!isRegularFile) {
    throw new PlainSyntaxError(`Plain syntax error: Link ${target}${where} must be a file (resolved to ${resolved}).`);
  }

  return { text, target };
}

export function findLinkedResources(nodes: AnyNode[], dirs: string[] = [], where = ""): LinkedResource[] {
  const resources: LinkedResource[] = [];
  for (const node of nodes) {
    for (const link of traverse(node, "link")) {
      resources.push(validateLinkNode(link, dirs, where));
    }
  }
  return resources;
}

export function checkSectionForLinkedResources(section: AnyNode, dirs: string[] = []): void {
  const children = section.children ?? [];
  for (const child of children) {
    const resources = findLinkedResources([child], dirs);
    if (resources.length > 0) {
      child.linked_resources = resources;
    } else {
      delete child.linked_resources;
    }
  }
}

export function checkForLinkedResources(plainSource: ParsedPlainSource, dirs: string[] = []): void {
  for (const heading of Object.keys(plainSource)) {
    if (heading === FUNCTIONAL_REQUIREMENTS) {
      for (const func of functionalitiesOf(plainSource)) {
        func.linkedResources = findLinkedResources(func.body, dirs);
      }
    } else {
      const section = sectionOf(plainSource, heading);
      if (section) {
        checkSectionForLinkedResources({ type: "section", children: section.children }, dirs);
      }
    }
  }
}
