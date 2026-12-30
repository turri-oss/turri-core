// conformance tests of plain:render-markdown
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain, requireDefined } from "./support/plain.ts";

// conformance scenario source-gaps of plain:render-markdown
await test("source-gaps: preserves exact consecutive blank lines for document and block sequence", async () => {
  const { parseMarkdown, renderToMarkdown, renderTokens } = await loadPlain();
  const source = "First\n\n\nSecond\n- one\n- two";

  const doc = parseMarkdown(source);
  assert.strictEqual(renderToMarkdown(doc), source);
  const children = requireDefined(doc.children, "Expected root children");
  assert.strictEqual(renderTokens(children), source);
});

// conformance scenario render-link of plain:render-markdown
await test("render-link: renders bullet link as backticked resource marker", async () => {
  const { parseMarkdown, renderToMarkdown } = await loadPlain();
  const doc = parseMarkdown("- [A](t)");

  assert.strictEqual(renderToMarkdown(doc), "- `[resource]A`");
});
