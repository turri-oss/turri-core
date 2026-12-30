// conformance tests of plain:read-directives
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain } from "./support/plain.ts";

// conformance scenario single-import of plain:read-directives
await test("single-import: parses CRLF frontmatter with single import, extra key and trimmed body", async () => {
  const { readPlainSourceMetadata } = await loadPlain();
  const source = "---\r\nimports: common\r\npriority: 3\r\n---\r\n\r\nHello\r\n";

  const post = readPlainSourceMetadata(source);
  assert.deepStrictEqual(post.metadata, {
    imports: ["common"],
    priority: 3,
  });
  assert.strictEqual(post.content, "Hello");
});
