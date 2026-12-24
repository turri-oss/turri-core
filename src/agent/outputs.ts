import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { maskSecrets, pulseWrote } from "../context/index.ts";
import { modulesScratchDir } from "../project/index.ts";

/**
 * Output truncation and full-output keeping (`read_output`) for confined shells and test runs.
 */

/** Up to this much of a run's output is shown: all of it when it fits, otherwise its end. */
const MAX_OUTPUT_CHARS = 60_000;

/** Full outputs kept per project, newest first; older ones are removed. */
const MAX_LOGS = 100;

export function truncateOutput(text: string, log?: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const cut = text.length - MAX_OUTPUT_CHARS;
  const where = log !== undefined ? ` - the whole output is kept as \`${basename(log)}\`: call read_output with that id - it is not a file in your folder` : "";
  return `... [${cut} characters cut from the start${where}] ...\n\n${text.slice(-MAX_OUTPUT_CHARS)}`;
}

/** A test run's output up to this long is shown whole. */
const TEST_OUTPUT_WHOLE = 16_000;
const TRACE_LINES = 20;
const END_LINES = 80;

const FAILURE_LINE =
  /FAIL|ERROR|Error:|Exception|Traceback|Assertion|AssertionError|expected|Caused by|panicked|✗|✕|×|<<<|BUILD (SUCCESS|FAILURE)|Tests run:|tests? (passed|failed)|\d+ (passed|failed)|Ran \d+ tests?|^(OK|FAILED)\b/;
const LOG_NOISE = /^\S*\s*\S*\s*(DEBUG|TRACE)\b|^\[?(DEBUG|TRACE)\]?\s/;

export function shownTestOutput(text: string, log?: string, canRead = true): string {
  if (text.length <= TEST_OUTPUT_WHOLE) return text;
  const lines = text.split("\n");
  const keep = new Set<number>();
  lines.forEach((line, index) => {
    if (LOG_NOISE.test(line) || !FAILURE_LINE.test(line)) return;
    for (let at = index; at < Math.min(lines.length, index + TRACE_LINES); at += 1) {
      if (at > index && LOG_NOISE.test(lines[at]!)) break;
      keep.add(at);
    }
  });
  for (let at = Math.max(0, lines.length - END_LINES); at < lines.length; at += 1) if (!LOG_NOISE.test(lines[at]!)) keep.add(at);
  const shown: string[] = [];
  let left = 0;
  lines.forEach((line, index) => {
    if (keep.has(index)) {
      if (left > 0) shown.push(`    ... [${left} lines left out] ...`);
      left = 0;
      shown.push(line);
    } else left += 1;
  });
  if (left > 0) shown.push(`    ... [${left} lines left out] ...`);
  let body = shown.join("\n");
  if (body.length > TEST_OUTPUT_WHOLE) body = `... [the start cut] ...\n${body.slice(-TEST_OUTPUT_WHOLE)}`;
  const where =
    log !== undefined
      ? !canRead
        ? `retained output id: \`${basename(log)}\``
        : `the whole is kept as \`${basename(log)}\`: call read_output with that id for the rest - it is not a file in your folder`
      : "the rest was not kept";
  return `[turri: the run printed ${lines.length} lines; shown are its failures, its counts and its end - ${where}]\n${body}`;
}

export function outputsDir(dir: string): string {
  return join(modulesScratchDir(dir), "logs");
}

export function keepOutput(dir: string, label: string, output: string | Buffer): string | undefined {
  try {
    const logs = outputsDir(dir);
    mkdirSync(logs, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = label.replace(/[^\w.-]+/g, "_").slice(0, 60);
    const file = join(logs, `${stamp}-${name}.log`);
    writeFileSync(file, typeof output === "string" ? maskSecrets(output) : maskSecrets(output.toString("utf8")));
    pulseWrote(file);
    const all = readdirSync(logs).sort();
    for (const old of all.slice(0, Math.max(0, all.length - MAX_LOGS))) rmSync(join(logs, old), { force: true });
    return file;
  } catch {
    return undefined;
  }
}

export function keepFullOutput(dir: string, label: string, output: string): string | undefined {
  if (output.length <= MAX_OUTPUT_CHARS) return undefined;
  return keepOutput(dir, label, output);
}

export function keepTestOutput(dir: string, label: string, output: string): string | undefined {
  if (output.length <= TEST_OUTPUT_WHOLE) return undefined;
  return keepOutput(dir, label, output);
}

const SHELL_FULL_OUTPUT = /Full output: (\S+)\]$/;

export function keptShellOutput(dir: string, text: string): string {
  const found = SHELL_FULL_OUTPUT.exec(text);
  if (found === null) return text;
  let kept: string | undefined;
  try {
    kept = keepOutput(dir, "bash", readFileSync(found[1]!));
  } catch {
    kept = undefined;
  }
  const pointer =
    kept !== undefined
      ? `The whole output is kept as \`${basename(kept)}\`: call read_output with that id - it is not a file in your folder]`
      : "The rest of the output was not kept]";
  return text.slice(0, found.index) + pointer;
}

const READ_OUTPUT_LINES = 2000;

export function readOutputTool(dir: string) {
  return defineTool({
    name: "read_output",
    label: "Read output",
    description:
      "Read the whole of an output that was cut short - a test run's or a command's - by the id the cut named: a range of " +
      "lines (offset, from 1, and limit), or only the lines matching a pattern (a regular expression). Each line comes " +
      "with its number.",
    promptSnippet: "read_output: the whole of a cut output, by the id the cut named",
    parameters: Type.Object({
      id: Type.String({ description: "The id the cut output named, e.g. 2026-10-05T10-00-00-000Z-run_unittests.sh.log" }),
      offset: Type.Optional(Type.Number({ description: "The first line to show, from 1" })),
      limit: Type.Optional(Type.Number({ description: `How many lines to show (at most ${READ_OUTPUT_LINES})` })),
      pattern: Type.Optional(Type.String({ description: "Show only the lines matching this regular expression" })),
    }),
    async execute(_id, params: { id: string; offset?: number; limit?: number; pattern?: string }) {
      const logs = outputsDir(dir);
      const file = join(logs, params.id);
      if (basename(params.id) !== params.id || !existsSync(file)) {
        throw new Error(`${params.id} is not an output turri kept. Use the id a cut output named, as it named it.`);
      }
      const lines = maskSecrets(readFileSync(file, "utf8")).split("\n");
      const numbered = lines.map((line, index) => ({ line, number: index + 1 }));
      let text: string;
      if (params.pattern !== undefined) {
        const pattern = new RegExp(params.pattern);
        const matching = numbered.filter(({ line }) => pattern.test(line));
        const shown = matching.slice(0, READ_OUTPUT_LINES);
        const more = matching.length > shown.length ? `, the first ${shown.length} shown` : "";
        text = [
          ...shown.map(({ line, number }) => `${number}: ${line}`),
          `[${matching.length} line${matching.length === 1 ? "" : "s"} of ${lines.length} match${matching.length === 1 ? "es" : ""} ${params.pattern}${more}]`,
        ].join("\n");
      } else {
        const from = Math.max(1, Math.floor(params.offset ?? 1));
        const count = Math.min(READ_OUTPUT_LINES, Math.max(1, Math.floor(params.limit ?? READ_OUTPUT_LINES)));
        const shown = numbered.slice(from - 1, from - 1 + count);
        const last = from + shown.length - 1;
        text = [...shown.map(({ line, number }) => `${number}: ${line}`), `[lines ${from}-${last} of ${lines.length}]`].join("\n");
      }
      return { content: [{ type: "text" as const, text: truncateOutput(text) }], details: { id: params.id } };
    },
  });
}

export function shownOutput(dir: string, label: string, output: string): string {
  return truncateOutput(output, keepFullOutput(dir, label, output));
}
