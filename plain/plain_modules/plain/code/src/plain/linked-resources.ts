/**
 * Linked resource validation and attempted-path tracking.
 * Implements `plain:track-links`.
 */

import fs from "node:fs";
import path from "node:path";
import { PlainSyntaxError } from "./errors.ts";
import { isFile } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import { getRawText, lineNumber, traverse, type AnyNode, type LinkedResource } from "./markdown.ts";
import { LIST_SECTION_HEADINGS } from "./memento.ts";
import { functionalitiesOf, sectionOf, type ParsedPlainSource } from "./sections.ts";

let activeLinkedPaths: string[] | undefined;

// plain:track-links: check whether a link target has a URI scheme
export function hasScheme(target: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target);
}

// plain:track-links: resolve a linked resource across directories, recording all attempted paths
export function resolveLinkedResource(dirs: string[], target: string): string | null {
  for (const dir of dirs) {
    const candidate = path.join(dir, target);
    if (activeLinkedPaths && !activeLinkedPaths.includes(candidate)) {
      activeLinkedPaths.push(candidate);
    }
    if (isFile(candidate)) {
      return candidate;
    }
    if (fs.existsSync(candidate)) {
      return null;
    }
  }
  return null;
}

import { missingLinkError } from "./link-errors.ts";

// plain:track-links: run a function while recording all attempted linked resource paths, even on failure
export function parseNoting<T>(run: () => T): { parsed?: T; error?: unknown; linked: string[] } {
  const previous = activeLinkedPaths;
  const linked: string[] = [];
  activeLinkedPaths = linked;
  try {
    const parsed = run();
    return { parsed, linked };
  } catch (error) {
    return { error, linked };
  } finally {
    activeLinkedPaths = previous;
  }
}

// plain:track-links: extract links from an AST node
export function linksIn(section: AnyNode): Array<{ text: string; target: string; node: AnyNode }> {
  const links = traverse(section, "link");
  return links.map((node) => {
    const children = node.children ?? [];
    const text = children.length === 1 ? getRawText(children[0]!) : "";
    const target = typeof node.url === "string" ? node.url : "";
    return { text, target, node };
  });
}

function validateLinkNode(link: AnyNode, dirs: string[], prefix: string): LinkedResource {
  const children = link.children ?? [];
  if (children.length !== 1) {
    throw new PlainSyntaxError(`Plain syntax error: ${prefix}line ${lineNumber(link)}: link must have a single child.`);
  }
  const label = getRawText(children[0]!);
  const target = typeof link.url === "string" ? link.url : "";
  if (!target || path.isAbsolute(target) || hasScheme(target)) {
    throw new PlainSyntaxError(`Plain syntax error: ${prefix}line ${lineNumber(link)}: link target '${target}' must be a relative path.`);
  }
  if (target.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${prefix}line ${lineNumber(link)}: link target '${target}' cannot be a ${PLAIN_SOURCE_FILE_EXTENSION} file.`,
    );
  }
  if (!resolveLinkedResource(dirs, target)) {
    throw missingLinkError(target, dirs, prefix ? prefix.replace(/:\s*$/, "") : "");
  }
  return { text: label, target };
}

// plain:track-links: validate and collect linked resources from AST nodes
export function findLinkedResources(nodes: AnyNode[], dirs: string[] = [], where = ""): LinkedResource[] {
  const resources: LinkedResource[] = [];
  const prefix = where ? `${where}: ` : "";
  for (const node of nodes) {
    for (const link of traverse(node, "link")) {
      resources.push(validateLinkNode(link, dirs, prefix));
    }
  }
  return resources;
}

// plain:track-links: validate and attach linked_resources on a section node
export function checkSectionForLinkedResources(section: AnyNode, dirs: string[] = []): void {
  const links = findLinkedResources([section], dirs);
  if (links.length > 0) {
    section.linked_resources = links;
  }
}

// plain:track-links: validate linked resources across all sections of a ParsedPlainSource
export function checkForLinkedResources(plainSource: ParsedPlainSource, dirs: string[] = []): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    const sec = sectionOf(plainSource, heading);
    if (!sec) continue;
    for (const item of sec.children) {
      checkSectionForLinkedResources(item, dirs);
    }
  }
  for (const fn of functionalitiesOf(plainSource)) {
    fn.linkedResources = findLinkedResources(fn.body, dirs, fn.id);
  }
}
