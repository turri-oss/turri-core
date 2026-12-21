import { existsSync, statSync } from "node:fs";
import { join, resolve, isAbsolute, extname, basename } from "node:path";
import { PlainSyntaxError } from "./errors.ts";
import { type AnyNode, traverse, type LinkedResource } from "./markdown.ts";
import { LIST_SECTION_HEADINGS } from "./memento.ts";

import { type ParsedPlainSource, sectionOf, functionalitiesOf } from "./sections.ts";

export function hasScheme(target: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target);
}

/**
 * Port of loaders.resolve_linked_resource: a link's file, in the first of the folders resources are loaded from - the
 * memento's own folder first, then the other template folders - where it exists, or null. Existence, not being a file,
 * decides the match, as in `open_from`'s search. Links are relative to the memento, so a memento in a subfolder is checked
 * where it is, wherever turri was started.
 */
export function resolveLinkedResource(dirs: string[], target: string): string | null {
  for (const dir of dirs) {
    const candidate = join(dir, target);
    consulted?.add(resolve(candidate));
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * The linked files a parse looked for, found or not, while one runs: a kept parse holds while each is as it was - a
 * resource written after a parse that did not find it is seen, though it is in a folder the fingerprint does not walk.
 */
let consulted: Set<string> | undefined;

/** A parse, with every linked file it looked for gathered as it ran. */
export function parseNoting<T>(run: () => T): { parsed?: T; error?: unknown; linked: string[] } {
  const outer = consulted;
  const mine = new Set<string>();
  consulted = mine;
  try {
    return { parsed: run(), linked: [...mine] };
  } catch (error) {
    return { error, linked: [...mine] };
  } finally {
    // A parse inside another's - an import, a base module - is part of what the outer one looked for too.
    if (outer !== undefined) for (const path of mine) outer.add(path);
    consulted = outer;
  }
}

/** The links written in an item - what each says and where it points - as the parser reads them, checked or not. */
export function linksIn(section: AnyNode): Array<{ text: string; target: string; node: AnyNode }> {
  return [...traverse(section, "link")].map((link) => ({ text: String(link.children?.[0]?.value ?? ""), target: String(link.url ?? ""), node: link }));
}

/**
 * The links in the blocks, each checked to be a relative path to an existing file that is not a .plain file.
 * `where` names the place of the links in error messages, e.g. " in test plain file 'tests/m/f.plain', scenario `s`".
 */
export function findLinkedResources(nodes: AnyNode[], dirs: string[] = [], where = ""): LinkedResource[] {
  const linkedResources: LinkedResource[] = [];

  for (const { text, target, node: link } of nodes.flatMap((node) => linksIn(node))) {
    const children = link.children ?? [];

    if (hasScheme(target) || isAbsolute(target)) {
      throw new PlainSyntaxError(`Plain syntax error: Only relative links are allowed${where} (text: ${text}, target: ${target}).`);
    }

    const file = resolveLinkedResource(dirs, target);
    if (file === null) {
      const searched = dirs.map((dir, index) => `  ${index + 1}. ${dir}`).join("\n");
      throw new PlainSyntaxError(
        `Plain syntax error: Link ${target}${where} does not exist. ` +
          "Linked resources are looked up relative to the following directories " +
          `(highest to lowest precedence):\n${searched}`,
      );
    }

    if (!statSync(file).isFile()) {
      throw new PlainSyntaxError(`Plain syntax error: Link ${target}${where} must be a file (resolved to ${file}).`);
    }

    if (children.length !== 1) {
      throw new PlainSyntaxError(`Plain syntax error: Link${where} must have text specified (link: ${target}).`);
    }

    if (extname(basename(target)) === ".plain") {
      throw new PlainSyntaxError(
        `Referenced resource '${target}'${where} is a .plain file. ` +
          "Referencing .plain files through Linked Resources is not supported. " +
          "Please list the module under `imports:` to include definitions or implementation/test requirements from another module.",
      );
    }

    linkedResources.push({ text, target });
  }

  return linkedResources;
}

export function checkSectionForLinkedResources(section: AnyNode, dirs: string[] = []): void {
  const linkedResources = findLinkedResources([section], dirs);
  if (linkedResources.length > 0) section.linked_resources = linkedResources;
}

export function checkForLinkedResources(plainSource: ParsedPlainSource, dirs: string[] = []): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    for (const requirement of sectionOf(plainSource, heading)?.children ?? []) checkSectionForLinkedResources(requirement, dirs);
  }
  for (const functionality of functionalitiesOf(plainSource)) {
    functionality.linkedResources = findLinkedResources(functionality.body, dirs);
  }
}
