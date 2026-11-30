import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureDir } from "./state.ts";

/**
 * The brief a capture is given (docs/capture.md, "The chat"): compiled before it starts from what is there already -
 * the codebase's README, its AGENTS.md or CLAUDE.md, the names of its docs, what the person said in the chat - never
 * asked for. The sort, the overview's root and the writers read it: that `scripts/` is tooling, how the tests are run,
 * the team's words for its concepts.
 */

/** The most characters of one file, of one thing the person said, and of the whole brief. */
const FILE_CHARS = 4000;
const SAID_CHARS = 600;
const BRIEF_CHARS = 14_000;

function excerpt(file: string): string | undefined {
  try {
    const text = readFileSync(file, "utf8").trim();
    return text.length > FILE_CHARS ? `${text.slice(0, FILE_CHARS)}\n[... ${text.length - FILE_CHARS} more characters]` : text;
  } catch {
    return undefined;
  }
}

/** The brief for a capture of `root`, from its own files and what the person said - the newest last. */
export function compileBrief(root: string, said: string[]): string {
  const sections: string[] = ["# The brief", "", "Compiled before the capture from what was there already - nothing was asked."];
  const spoken = said.map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("/")).slice(-10);
  if (spoken.length > 0) sections.push("", "## What the person said in the chat", "", ...spoken.map((line) => `- ${(line.length > SAID_CHARS ? `${line.slice(0, SAID_CHARS)}...` : line).replace(/\n+/g, " ")}`));
  const names = existsSync(root) ? readdirSync(root) : [];
  for (const name of names.filter((candidate) => /^(readme(\..+)?|agents\.md|claude\.md)$/i.test(candidate)).sort()) {
    const text = excerpt(join(root, name));
    if (text !== undefined && text !== "") sections.push("", `## ${name}`, "", text);
  }
  const docs = join(root, "docs");
  if (existsSync(docs) && statSync(docs).isDirectory()) {
    const pages = readdirSync(docs).filter((name) => /\.(md|mdx|rst|txt)$/i.test(name)).sort();
    if (pages.length > 0) sections.push("", "## Its docs", "", ...pages.slice(0, 40).map((page) => `- docs/${page}${headingOf(join(docs, page))}`));
  }
  const brief = sections.join("\n");
  return brief.length > BRIEF_CHARS ? `${brief.slice(0, BRIEF_CHARS)}\n[... cut]` : brief;
}

function headingOf(file: string): string {
  try {
    const heading = /^#\s+(.+)$/m.exec(readFileSync(file, "utf8"))?.[1];
    return heading !== undefined ? ` - ${heading.trim()}` : "";
  } catch {
    return "";
  }
}

/** Put the brief where the capture reads it: `<plainDir>/.turri/capture/brief.md`. */
export function writeBrief(plainDir: string, brief: string): string {
  mkdirSync(join(plainDir, ".turri", "capture"), { recursive: true });
  const file = join(captureDir(plainDir), "brief.md");
  writeFileSync(file, `${brief}\n`);
  return file;
}

/** What the person said in a chat, from its session's entries: their messages' text, oldest first. */
export function personSaid(entries: unknown[]): string[] {
  const said: string[] = [];
  for (const entry of entries) {
    const { type, message } = entry as { type?: string; message?: { role?: string; content?: unknown } };
    if (type !== "message" || message?.role !== "user") continue;
    const parts = typeof message.content === "string" ? [{ type: "text", text: message.content }] : Array.isArray(message.content) ? (message.content as Array<{ type?: string; text?: string }>) : [];
    const text = parts.filter((part) => part.type === "text" && part.text !== undefined).map((part) => part.text!.trim()).join(" ").trim();
    if (text !== "") said.push(text);
  }
  return said;
}
