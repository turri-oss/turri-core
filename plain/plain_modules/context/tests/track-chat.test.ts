// conformance tests of context:track-chat
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext } from "./support/context.ts";

// conformance scenario nested-chats of context:track-chat
void test("nested-chats: preserves chat identity and question set across async pause and restores outer scopes", async () => {
  const { currentChat, inChat } = await loadContext();

  const askingA = new Set<() => void>([() => {}]);
  const askingB = new Set<() => void>([() => {}]);
  const chatA = { id: "A", asking: askingA };
  const chatB = { id: "B", asking: askingB };

  assert.strictEqual(currentChat(), undefined);

  await inChat(chatA, async () => {
    assert.strictEqual(currentChat(), chatA);

    await inChat(chatB, async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const active = currentChat();
      assert.strictEqual(active, chatB);
      assert.strictEqual(active.asking, askingB);
    });

    const restored = currentChat();
    assert.strictEqual(restored, chatA);
    assert.strictEqual(restored.asking, askingA);
  });

  assert.strictEqual(currentChat(), undefined);
});
