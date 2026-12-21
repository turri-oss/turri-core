import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parseModelChoice, type ChatModelNamed } from "../project/index.ts";

/**
 * A person's chat runs on harness-model, as turri starts pi with it: put on it as the chat starts, and again whenever
 * harness-model changes - read from the project's config each time, so a chat opened after a change starts on the new
 * one. A model the person chooses in a chat holds until harness-model changes again.
 *
 * While harness-model cannot be reached here - no such model, or its provider not signed in, or a config that does not
 * parse naming none for certain - the chat sends nothing to a model: pi's own choice instead would be the first provider
 * with credentials, an AWS account the person's shell has, say, billed there unseen. What is typed is refused before it
 * enters the chat; and the chat is put on turri's own stand-in, which sends nothing anywhere and ends the turn saying
 * why, so a turn started any other way - a command's message, a front end's own, a pulse's end - reaches no model either.
 * It is said, and the front end hears it, until a sign-in or a change to the config puts the chat on a model it can
 * reach: harness-model, or - unset - the model it was on before. pi lists the stand-in among its models only while a
 * chat is on it, and a chat the person puts on it is put back. The sentinel's chat is not one of these: its model is
 * models.sentinel.
 */

/**
 * harness-model as a chat cannot be on it, and why: no such model here (`unknown`), its provider not signed in
 * (`signed-out`) - each with the model and its provider - or config.turri.yaml does not parse and names no model for
 * certain (`config-invalid`), with why it does not parse.
 */
export type ModelOutOfReach =
  | {
      /** The model, provider/model-id. */
      model: string;
      provider: string;
      why: "unknown" | "signed-out";
    }
  | {
      why: "config-invalid";
      /** Why config.turri.yaml does not parse: its line, and what is wrong there. */
      problem: string;
    };

/** turri's stand-in for a model, which a person's chat is put on while it cannot be on harness-model: it sends nothing. */
export const NOTHING_SENT = { provider: "turri", id: "nothing-sent" } as const;

/**
 * turri's stand-in, registered with pi: a provider whose one model sends nothing anywhere - every request ends at once in
 * an error that says why, the turn with it.
 */
function registerNothingSent(pi: Pick<ExtensionAPI, "registerProvider">, said: () => string): void {
  pi.registerProvider(NOTHING_SENT.provider, {
    name: "turri",
    baseUrl: "turri:nothing-sent",
    apiKey: "turri",
    api: "turri-nothing-sent",
    streamSimple: () => {
      throw new Error(said());
    },
    models: [
      {
        id: NOTHING_SENT.id,
        name: "nothing is sent - harness-model cannot be reached",
        reasoning: false,
        input: ["text", "image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 1,
      },
    ],
  });
}

/**
 * turri's stand-in across a session's chats. It is registered with a chat's pi as that chat is put on it, and taken back
 * from every pi it was registered with once no chat is on it: pi lists it among its models only while a chat is on it,
 * so it is not there to be chosen, or saved as pi's default model, otherwise.
 */
export interface NothingSent {
  /** `chat` is put on it: registered with its pi if it is not yet. A request on it ends in why `chat` cannot be on a model. */
  park(chat: object, pi: Pick<ExtensionAPI, "registerProvider" | "unregisterProvider">, why: () => ModelOutOfReach | undefined): void;
  /** `chat` is off it - on a model again, or closed: with the last one off, it is taken back from pi. */
  leave(chat: object): void;
}

export function nothingSent(): NothingSent {
  const parked = new Map<object, () => ModelOutOfReach | undefined>();
  const registeredWith = new Set<Pick<ExtensionAPI, "registerProvider" | "unregisterProvider">>();
  // The chats of a session share their project's config and sign-ins: why one of them cannot be on a model now is why
  // any is. None, while a chat is on it with no model to go to.
  const said = () => {
    for (const why of parked.values()) {
      const now = why();
      if (now !== undefined) return outOfReachText(now);
    }
    return "Nothing was sent: this chat is on turri's stand-in, turri/nothing-sent, which sends nothing anywhere - choose the model it talks to.";
  };
  return {
    park(chat, pi, why) {
      parked.set(chat, why);
      if (registeredWith.has(pi)) return;
      registerNothingSent(pi, said);
      registeredWith.add(pi);
    },
    leave(chat) {
      if (!parked.delete(chat) || parked.size > 0) return;
      for (const pi of registeredWith) {
        try {
          pi.unregisterProvider(NOTHING_SENT.provider);
        } catch {
          /* its chat's runtime let go: nothing of it left to take back */
        }
      }
      registeredWith.clear();
    },
  };
}

/** A model of pi's registry. */
type Model = NonNullable<ReturnType<ExtensionContext["modelRegistry"]["find"]>>;

const isStandIn = (model: { provider: string; id: string } | undefined): boolean => model?.provider === NOTHING_SENT.provider && model.id === NOTHING_SENT.id;

export interface HarnessFollower {
  /** Put the chat on harness-model if it is not on it as the config has it now, or say why it cannot be. */
  check(ctx: ExtensionContext): Promise<void>;
  /** harness-model as it cannot be reached now - none while the chat is on it, or harness-model is unset. */
  outOfReach(): ModelOutOfReach | undefined;
  /**
   * The chat was put on a model (pi's `model_select`), the one it was on before `previous`. turri's stand-in, while the
   * chat can be on a model - the person chose it - sends nothing: the chat is put back, on `previous` or harness-model.
   * True when it was.
   */
  selected(ctx: ExtensionContext, previous: Model | undefined): Promise<boolean>;
  /** The chat is closed: off turri's stand-in, if it was on it. */
  closed(): void;
}

export function followHarnessModel(options: {
  /** harness-model as the config names it now (`chatHarnessModel`): provider/model-id[:thinking], or none - and why the config does not parse. */
  wanted: () => ChatModelNamed;
  /** pi, for turri's stand-in: registered with it as the chat is put on it. */
  pi: Pick<ExtensionAPI, "registerProvider" | "unregisterProvider">;
  /** turri's stand-in, as the session's chats share it. */
  standIn: NothingSent;
  setModel: (model: Model) => Promise<boolean>;
  setThinking: (level: string) => void;
  /** What cannot be reached now changed: none once it can be. */
  changed: (outOfReach: ModelOutOfReach | undefined) => void;
}): HarnessFollower {
  /** The harness-model the chat was last put on: until it changes, a model the person chose holds. */
  let settled: string | undefined;
  let outOfReach: ModelOutOfReach | undefined;
  /** The chat, to turri's stand-in. */
  const chat = {};
  /** The model the chat was on as turri put it on the stand-in: where it goes back to, harness-model unset. */
  let before: Model | undefined;
  const reach = (now: ModelOutOfReach | undefined) => {
    if (JSON.stringify(now) === JSON.stringify(outOfReach)) return;
    outOfReach = now;
    options.changed(now);
  };
  /** `model` as pi's registry has it now, with its provider signed in - none when it has not. */
  const signedIn = (ctx: ExtensionContext, model: { provider: string; id: string } | undefined): Model | undefined => {
    if (model === undefined || isStandIn(model)) return undefined;
    try {
      const found = ctx.modelRegistry.find(model.provider, model.id);
      return found !== undefined && ctx.modelRegistry.hasConfiguredAuth(found) ? found : undefined;
    } catch {
      return undefined; // a registry let go
    }
  };
  /** Out of reach: said, and the chat put on turri's stand-in - so no turn, however it starts, reaches a model. */
  const unreachable = async (ctx: ExtensionContext, now: ModelOutOfReach) => {
    settled = undefined;
    reach(now);
    options.standIn.park(chat, options.pi, () => outOfReach);
    const on = ctx.model;
    if (isStandIn(on)) return;
    let standIn: Model | undefined;
    try {
      standIn = ctx.modelRegistry.find(NOTHING_SENT.provider, NOTHING_SENT.id);
    } catch {
      /* a registry let go: nothing to put it on */
    }
    if (standIn !== undefined && (await options.setModel(standIn))) before = on;
  };
  /** Back in reach, on `model` - or, harness-model unset, pi's own choice: the model it was on before the stand-in, else the first pi can send to. */
  const offStandIn = async (ctx: ExtensionContext, model?: Model): Promise<void> => {
    if (isStandIn(ctx.model)) {
      let available: Model[] = [];
      try {
        if (model === undefined) available = ctx.modelRegistry.getAvailable();
      } catch {
        /* a registry let go */
      }
      const to = model ?? [before, ...available].map((candidate) => signedIn(ctx, candidate)).find((found) => found !== undefined);
      // Nowhere to go: kept on it, which says so.
      if (to === undefined || !(await options.setModel(to))) return;
    }
    before = undefined;
    options.standIn.leave(chat);
  };
  const check = async (ctx: ExtensionContext): Promise<void> => {
    const named = options.wanted();
    // A config that does not parse, naming no model for certain: none, rather than pi's own choice.
    if (named.modelId === undefined && named.problem !== undefined) return unreachable(ctx, { why: "config-invalid", problem: named.problem });
    const wanted = named.modelId ?? "";
    const { model, thinking } = parseModelChoice(wanted);
    // Unset, or a thinking level alone: pi's own choice of model, as turri has it.
    if (model === undefined) {
      await offStandIn(ctx);
      if (thinking !== undefined && settled !== wanted) options.setThinking(thinking);
      settled = wanted;
      return reach(undefined);
    }
    if (settled === wanted && outOfReach === undefined) return;
    const slash = model.indexOf("/");
    const provider = slash > 0 ? model.slice(0, slash) : model;
    let found: Model | undefined;
    let signed = false;
    try {
      found = slash > 0 ? ctx.modelRegistry.find(provider, model.slice(slash + 1)) : undefined;
      signed = found !== undefined && ctx.modelRegistry.hasConfiguredAuth(found);
    } catch {
      /* a registry let go: as if there were no such model */
    }
    if (found === undefined || !signed) return unreachable(ctx, { model, provider, why: found === undefined ? "unknown" : "signed-out" });
    const on = ctx.model;
    if (on === undefined || on.provider !== found.provider || on.id !== found.id) {
      if (!(await options.setModel(found))) return unreachable(ctx, { model, provider, why: "signed-out" });
    }
    await offStandIn(ctx, found);
    if (thinking !== undefined) options.setThinking(thinking);
    settled = wanted;
    reach(undefined);
  };
  return {
    check,
    outOfReach: () => outOfReach,
    async selected(ctx, previous) {
      if (outOfReach !== undefined || !isStandIn(ctx.model)) return false;
      const back = signedIn(ctx, previous);
      if (back === undefined || !(await options.setModel(back))) {
        settled = undefined;
        await check(ctx);
      }
      return !isStandIn(ctx.model);
    },
    closed: () => options.standIn.leave(chat),
  };
}

/** What the person is told when a message is not sent: harness-model out of reach, and what to do about it. */
export function outOfReachText(outOfReach: ModelOutOfReach): string {
  if (outOfReach.why === "config-invalid") {
    return (
      `Nothing was sent: ${outOfReach.problem} - so the model this project talks to cannot be told, and the chat sends ` +
      "nothing rather than reach one the project did not name. Put the file right, or name harness-model in it once, and it sends again."
    );
  }
  const why =
    outOfReach.why === "unknown"
      ? `there is no model ${outOfReach.model} here - check harness-model in config.turri.yaml, or the provider's extension`
      : `${outOfReach.provider} is not signed in - sign in to it, or choose another harness-model with /settings`;
  return `Nothing was sent: ${outOfReach.model}, the model this project talks to, cannot be reached - ${why}.`;
}
