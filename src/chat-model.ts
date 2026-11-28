import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { splitModelSpec, type ChatModelNamed } from "./config.ts";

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
 * reach. The sentinel's chat is not one of these: its model is models.sentinel.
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
 * an error that says why, the turn with it. Registered as a chat is first put on it, not before: a chat on harness-model
 * never sees it.
 */
function registerNothingSent(pi: ExtensionAPI, said: () => string): void {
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

/** A model of pi's registry. */
type Model = NonNullable<ReturnType<ExtensionContext["modelRegistry"]["find"]>>;

export interface HarnessFollower {
  /** Put the chat on harness-model if it is not on it as the config has it now, or say why it cannot be. */
  check(ctx: ExtensionContext): Promise<void>;
  /** harness-model as it cannot be reached now - none while the chat is on it, or harness-model is unset. */
  outOfReach(): ModelOutOfReach | undefined;
}

export function followHarnessModel(options: {
  /** harness-model as the config names it now (`chatHarnessModel`): provider/model-id[:thinking], or none - and why the config does not parse. */
  wanted: () => ChatModelNamed;
  /** pi, for turri's stand-in: registered as a chat is first put on it. */
  pi: Pick<ExtensionAPI, "registerProvider">;
  setModel: (model: Model) => Promise<boolean>;
  setThinking: (level: string) => void;
  /** What cannot be reached now changed: none once it can be. */
  changed: (outOfReach: ModelOutOfReach | undefined) => void;
}): HarnessFollower {
  /** The harness-model the chat was last put on: until it changes, a model the person chose holds. */
  let settled: string | undefined;
  let outOfReach: ModelOutOfReach | undefined;
  let registered = false;
  const reach = (now: ModelOutOfReach | undefined) => {
    if (JSON.stringify(now) === JSON.stringify(outOfReach)) return;
    outOfReach = now;
    options.changed(now);
  };
  /** Out of reach: said, and the chat put on turri's stand-in - so no turn, however it starts, reaches a model. */
  const unreachable = async (ctx: ExtensionContext, now: ModelOutOfReach) => {
    settled = undefined;
    reach(now);
    if (!registered) {
      registerNothingSent(options.pi as ExtensionAPI, () => outOfReachText(outOfReach ?? now));
      registered = true;
    }
    const on = ctx.model;
    if (on?.provider === NOTHING_SENT.provider && on.id === NOTHING_SENT.id) return;
    let standIn: Model | undefined;
    try {
      standIn = ctx.modelRegistry.find(NOTHING_SENT.provider, NOTHING_SENT.id);
    } catch {
      /* a registry let go: nothing to put it on */
    }
    if (standIn !== undefined) await options.setModel(standIn);
  };
  return {
    async check(ctx) {
      const named = options.wanted();
      // A config that does not parse, naming no model for certain: none, rather than pi's own choice.
      if (named.spec === undefined && named.problem !== undefined) return unreachable(ctx, { why: "config-invalid", problem: named.problem });
      const wanted = named.spec ?? "";
      const { model, thinking } = splitModelSpec(wanted);
      // Unset, or a thinking level alone: pi's own choice of model, as turri has it.
      if (model === undefined) {
        if (thinking !== undefined && settled !== wanted) options.setThinking(thinking);
        settled = wanted;
        return reach(undefined);
      }
      if (settled === wanted && outOfReach === undefined) return;
      const slash = model.indexOf("/");
      const provider = slash > 0 ? model.slice(0, slash) : model;
      let found: Model | undefined;
      let signedIn = false;
      try {
        found = slash > 0 ? ctx.modelRegistry.find(provider, model.slice(slash + 1)) : undefined;
        signedIn = found !== undefined && ctx.modelRegistry.hasConfiguredAuth(found);
      } catch {
        /* a registry let go: as if there were no such model */
      }
      if (found === undefined || !signedIn) return unreachable(ctx, { model, provider, why: found === undefined ? "unknown" : "signed-out" });
      const on = ctx.model;
      if (on === undefined || on.provider !== found.provider || on.id !== found.id) {
        if (!(await options.setModel(found))) return unreachable(ctx, { model, provider, why: "signed-out" });
      }
      if (thinking !== undefined) options.setThinking(thinking);
      settled = wanted;
      reach(undefined);
    },
    outOfReach: () => outOfReach,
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
