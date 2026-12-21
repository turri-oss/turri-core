import { describe, expect, it } from "vitest";
import { withCacheLifetimes, withSharedCachePoint } from "../../src/agent/provider-payload.ts";

const shared = "pi's prompt, the tools' guidelines, and every ***plain rule.\n\n";
const own = "You may read /tmp/copy-1 only.\n\nYour task: capture the parser.";

describe("a cache point after what agents of a kind share", () => {
  it("splits Bedrock's system prompt before the agent's own part, the same cache point after each", () => {
    const point = { type: "default" };
    const request = { modelId: "m", messages: [], system: [{ text: `${shared}${own}\n\n<cwd>/tmp/copy-1</cwd>` }, { cachePoint: point }] };
    expect(withSharedCachePoint(request, own)).toEqual({
      modelId: "m",
      messages: [],
      system: [{ text: shared }, { cachePoint: point }, { text: `${own}\n\n<cwd>/tmp/copy-1</cwd>` }, { cachePoint: point }],
    });
  });

  it("splits Anthropic's text block in two, each with the cache control", () => {
    const control = { type: "ephemeral" };
    const request = { system: [{ type: "text", text: `${shared}${own}`, cache_control: control }], messages: [] };
    expect(withSharedCachePoint(request, own)).toEqual({
      system: [
        { type: "text", text: shared, cache_control: control },
        { type: "text", text: own, cache_control: control },
      ],
      messages: [],
    });
  });

  it("leaves a request as it is with no room for another cache point, no cache point, or no shared part before the agent's own", () => {
    const full = {
      system: [{ type: "text", text: `${shared}${own}`, cache_control: {} }],
      tools: [{ cache_control: {} }],
      messages: [{ cache_control: {} }, { cache_control: {} }],
    };
    expect(withSharedCachePoint(full, own)).toBe(full);
    const uncached = { system: [{ text: `${shared}${own}` }] };
    expect(withSharedCachePoint(uncached, own)).toBe(uncached);
    const ownFirst = { system: [{ text: `${own}${shared}` }, { cachePoint: {} }] };
    expect(withSharedCachePoint(ownFirst, own)).toBe(ownFirst);
    const other = { input: "an OpenAI request" };
    expect(withSharedCachePoint(other, own)).toBe(other);
  });
});

describe("the prompt cache's lifetimes of a model", () => {
  it("gives Bedrock's Claude models Anthropic's - 5 minutes, an hour on long retention - and leaves the rest as they are", () => {
    const bedrock = { api: "bedrock-converse-stream", id: "global.anthropic.claude-opus-5-5" };
    expect(withCacheLifetimes(bedrock)).toEqual({ ...bedrock, promptCache: { short: 300, long: 3600 } });
    const known = { api: "anthropic-messages", id: "claude-opus-5-5", promptCache: { short: 300, long: 3600 } };
    expect(withCacheLifetimes(known)).toBe(known);
    const other = { api: "bedrock-converse-stream", id: "global.xai.grok-4.7" };
    expect(withCacheLifetimes(other)).toBe(other);
  });
});
