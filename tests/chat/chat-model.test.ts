import { describe, expect, it } from "vitest";
import { followHarnessModel, nothingSent, type ModelOutOfReach, type NothingSent } from "../../src/chat/chat-model.ts";
import type { ChatModelNamed } from "../../src/project/config-diagnostics.ts";

/**
 * turri's stand-in for a model, across a session's chats: what pi's registry holds of it, and where each chat is put, with
 * a pi and a chat context that hold only what the follower reads.
 */

interface Model {
  provider: string;
  id: string;
}

/** pi's model runtime, shared by the chats as a front end's are: models by provider. */
function runtime(models: Model[]) {
  const providers = new Map<string, { models: Model[]; stream?: () => unknown }>();
  for (const model of models) providers.set(model.provider, { models: [...(providers.get(model.provider)?.models ?? []), model] });
  const pi = {
    registerProvider(name: string, config: { models: Array<{ id: string }>; streamSimple?: () => unknown }) {
      providers.set(name, {
        models: config.models.map((model) => ({ provider: name, id: model.id })),
        ...(config.streamSimple !== undefined ? { stream: config.streamSimple } : {}),
      });
    },
    unregisterProvider(name: string) {
      providers.delete(name);
    },
  };
  const registry = {
    find: (provider: string, id: string) => providers.get(provider)?.models.find((model) => model.id === id),
    hasConfiguredAuth: () => true,
    getAvailable: () => [...providers.values()].flatMap((provider) => provider.models),
  };
  return {
    pi,
    registry,
    listed: (provider: string, id: string) => registry.find(provider, id) !== undefined,
    /** What a request on the stand-in ends with. */
    said: () => {
      try {
        providers.get("turri")?.stream?.();
      } catch (error) {
        return (error as Error).message;
      }
      return undefined;
    },
  };
}

/** A person's chat on `on`, following harness-model as `wanted` names it. */
function chat(world: ReturnType<typeof runtime>, standIn: NothingSent, on: Model | undefined, wanted: () => ChatModelNamed) {
  const ctx = { model: on, modelRegistry: world.registry };
  const heard: Array<ModelOutOfReach | undefined> = [];
  const follower = followHarnessModel({
    wanted,
    pi: world.pi as never,
    standIn,
    setModel: async (model) => {
      ctx.model = model;
      return true;
    },
    setThinking: () => {},
    changed: (outOfReach) => heard.push(outOfReach),
  });
  return { ctx, follower, heard, check: () => follower.check(ctx as never) };
}

const A = { provider: "counting", id: "model-a" };
const B = { provider: "counting", id: "model-b" };
const BROKEN: ChatModelNamed = { problem: "config.turri.yaml, line 3: conformance-tests is set twice" };

describe("a person's chat back in reach", () => {
  it("goes back to the model it was on before turri's stand-in when harness-model is unset - pi's own choice, as turri has it", async () => {
    const world = runtime([A, B]);
    let named: ChatModelNamed = BROKEN;
    const one = chat(world, nothingSent(), B, () => named);
    await one.check();
    expect(one.ctx.model).toMatchObject({ provider: "turri", id: "nothing-sent" });
    named = {};
    await one.check();
    expect(one.ctx.model).toEqual(B);
    expect(one.follower.outOfReach()).toBeUndefined();
    expect(one.heard.at(-1)).toBeUndefined();
  });

  it("goes to harness-model once it can be reached", async () => {
    const world = runtime([A, B]);
    let named: ChatModelNamed = { modelId: "counting/model-z" };
    const one = chat(world, nothingSent(), B, () => named);
    await one.check();
    expect(one.ctx.model).toMatchObject({ provider: "turri", id: "nothing-sent" });
    named = { modelId: "counting/model-a" };
    await one.check();
    expect(one.ctx.model).toEqual(A);
  });

  it("stays on the stand-in when there is no model to go to, saying so rather than an earlier reason", async () => {
    const world = runtime([]);
    let named: ChatModelNamed = BROKEN;
    const one = chat(world, nothingSent(), undefined, () => named);
    await one.check();
    expect(world.said()).toContain("Nothing was sent: config.turri.yaml, line 3: conformance-tests is set twice");
    named = {};
    await one.check();
    expect(one.ctx.model).toMatchObject({ provider: "turri", id: "nothing-sent" });
    expect(world.said()).toBe(
      "Nothing was sent: this chat is on turri's stand-in, turri/nothing-sent, which sends nothing anywhere - choose the model it talks to.",
    );
  });
});

describe("turri's stand-in among pi's models", () => {
  it("is there while a chat is on it, and goes with the last chat off it - back in reach, or closed", async () => {
    const world = runtime([A, B]);
    const standIn = nothingSent();
    let named: ChatModelNamed = BROKEN;
    const one = chat(world, standIn, A, () => named);
    const two = chat(world, standIn, A, () => named);
    const three = chat(world, standIn, A, () => named);
    expect(world.listed("turri", "nothing-sent")).toBe(false);
    await one.check();
    await two.check();
    await three.check();
    expect(world.listed("turri", "nothing-sent")).toBe(true);
    named = { modelId: "counting/model-b" };
    await one.check();
    expect(world.listed("turri", "nothing-sent")).toBe(true);
    three.follower.closed();
    expect(world.listed("turri", "nothing-sent")).toBe(true);
    await two.check();
    expect(world.listed("turri", "nothing-sent")).toBe(false);
    expect([one.ctx.model, two.ctx.model]).toEqual([B, B]);
  });

  it("puts a chat the person moves onto it back where it was, while harness-model can be reached", async () => {
    const world = runtime([A, B]);
    const standIn = nothingSent();
    let named: ChatModelNamed = BROKEN;
    const parked = chat(world, standIn, A, () => named);
    named = { modelId: "counting/model-a" };
    const one = chat(world, standIn, undefined, () => named);
    await one.check();
    named = BROKEN;
    await parked.check();
    named = { modelId: "counting/model-a" };
    // Chosen in pi's /model, the person on B before.
    one.ctx.model = world.registry.find("turri", "nothing-sent")!;
    expect(await one.follower.selected(one.ctx as never, B as never)).toBe(true);
    expect(one.ctx.model).toEqual(B);
    // Put there by turri itself, the chat out of reach: kept.
    named = BROKEN;
    await one.check();
    expect(await one.follower.selected(one.ctx as never, B as never)).toBe(false);
    expect(one.ctx.model).toMatchObject({ provider: "turri", id: "nothing-sent" });
  });
});
