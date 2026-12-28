import { fromMarkdown } from "mdast-util-from-markdown";

type Document = ReturnType<typeof fromMarkdown>;
// The work loop compares the same chain repeatedly, for code, tests and the map.
const keys = new Map<string, string>();

/** Compare rendered item bodies, never the source of a record or the text given to an agent.
 * Use block positions rather than guessing at bullets: a list can contain another list, a
 * continuation paragraph or a fenced example whose contents happen to look like either.
 */
export function markdownKey(markdown: string): string {
  const text = markdown.replace(/\r\n?/g, "\n");
  if (!text.includes("\n") && text === text.trim()) return text;
  const cached = keys.get(text);
  if (cached !== undefined) return cached;
  const key = blockKey(text);
  if (keys.size >= 1024) keys.clear();
  keys.set(text, key);
  return key;
}

function blockKey(text: string): string {
  const lines = text.split("\n");
  const literal = new Set<number>();
  const boundaries = new Set<number>();
  const visit = (node: Document | Document["children"][number]) => {
    if (node.type === "code" && node.position) {
      for (let line = node.position.start.line; line <= node.position.end.line; line++) literal.add(line);
    }
    if (node.type === "root" || node.type === "list" || node.type === "listItem" || node.type === "blockquote") {
      node.children.forEach((child, index) => {
        if (index > 0 && child.position) boundaries.add(child.position.start.line);
        visit(child);
      });
    }
  };
  const document = fromMarkdown(text);
  visit(document);
  // Records have always ignored padding around prose. An indented list or code block is not prose.
  const first = document.children[0];
  const proseStart = first?.type === "paragraph" ? first.position?.start.line : undefined;
  const result: string[] = [];
  let gap = false;
  for (const [index, raw] of lines.entries()) {
    const number = index + 1;
    const line = literal.has(number) ? raw : raw.trimEnd();
    if (line === "" && !literal.has(number)) {
      gap = result.length > 0;
      continue;
    }
    // One gap between sibling blocks even if they touched. A soft wrap in one paragraph stays a single newline.
    if (gap || boundaries.has(number)) result.push("");
    result.push(number === proseStart ? line.trimStart() : line);
    gap = false;
  }
  return result.join("\n");
}
