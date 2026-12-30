import { afterEach, describe, expect, it } from "vitest";
import { clientIdentity, currentChat, inChat, setClient, type ChatScope } from "../../src/context/index.ts";
import { coreIdentity } from "../../src/system/index.ts";

describe("track-chat", () => {
  it("tracks nested chats across async pauses and shares scope across loaded copies", async () => {
    expect(currentChat()).toBeUndefined();

    const chatA: ChatScope = { id: "A", asking: new Set([() => {}]) };
    const chatB: ChatScope = { id: "B", asking: new Set([() => {}]) };

    const copyUrl = new URL("../../src/context/chat-scope.ts?copy=2", import.meta.url).href;
    const copy = (await import(copyUrl)) as typeof import("../../src/context/chat-scope.ts");

    const returned = await inChat(chatA, async () => {
      expect(currentChat()).toBe(chatA);
      expect(copy.currentChat()).toBe(chatA);

      await inChat(chatB, async () => {
        await Promise.resolve();
        expect(currentChat()).toBe(chatB);
        expect(currentChat()?.asking).toBe(chatB.asking);
        expect(copy.currentChat()).toBe(chatB);
      });

      expect(currentChat()).toBe(chatA);
      return "done";
    });

    expect(returned).toBe("done");
    expect(currentChat()).toBeUndefined();
    expect(copy.currentChat()).toBeUndefined();
  });
});

describe("identify-client", () => {
  afterEach(() => {
    setClient(undefined);
  });

  it("reports registered client identity and restores core identity when cleared", () => {
    const core = coreIdentity();
    expect(clientIdentity()).toEqual({
      name: "@turri-dev/core",
      version: core.version,
      git_commit: core.git_commit,
      git_dirty: core.git_dirty,
    });

    setClient({ name: "desk", version: "2", changed: false, mode: "host" });
    expect(clientIdentity()).toEqual({
      name: "desk",
      version: "2",
      git_commit: null,
      git_dirty: false,
    });

    setClient({ name: "cli", version: "3", commit: "abc123" });
    expect(clientIdentity()).toEqual({
      name: "cli",
      version: "3",
      git_commit: "abc123",
      git_dirty: null,
    });

    setClient(undefined);
    expect(clientIdentity()).toEqual({
      name: "@turri-dev/core",
      version: core.version,
      git_commit: core.git_commit,
      git_dirty: core.git_dirty,
    });
  });
});
