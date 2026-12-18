import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { applyBedrockRegion } from "../models/index.ts";
import { projectModels, readProjectConfig } from "../project/index.ts";
import { initConfig, makerLabel, signInHelp } from "../models/index.ts";
import type { ModelPair } from "../project/index.ts";
import { askLogin, loginContext, providersOf, type LoginQuestions } from "../models/index.ts";
import { installedModelRuntime } from "../models/index.ts";
import { piModelCatalogue, signIn as signInHint, type ModelCatalogue } from "../models/index.ts";
import { signInState, type SignInSource, type SignInState } from "../models/index.ts";

/**
 * `/login` in the chat: `turri login`'s questions (login.ts) - which models the project runs on, the file's own kept or
 * others chosen - then the sign-in to their providers. The models written, the chat is put on harness-model as
 * /settings puts it, and a model the session was opened with gives way to the file's. The sign-in is the front end's -
 * pi's own dialog in the terminal (`signIn`) - or, where it has none, what to set is said. A provider signed in to
 * already says how - the account, a key pi keeps, the key in the shell - and may switch: another way through the front
 * end's sign-in, or back to the shell's key, the sign-in pi keeps forgotten. `/login <provider>` does it for that
 * provider alone. It takes pi's own /login over in the terminal (the CLI's pi-login.ts).
 */

export interface LoginCommandOptions {
  /** The project folder whose config.turri.yaml /login writes. */
  cwd: string;
  /** Sign in to a provider where the front end can - pi's own dialog: true once opened. Absent or false: what to set is said. */
  signIn?: (provider: string) => boolean | Promise<boolean>;
  /**
   * The models were written: a session's own models give way, and the chats go on harness-model - said only when it can
   * be reached (`reachable`), else the chat's own line says why it cannot. Says what it did, or nothing.
   */
  modelsWritten: (ctx: ExtensionContext, after: { reachable: boolean }) => Promise<string | undefined>;
  /** Forget the sign-in pi keeps for a provider, so the shell's key is read again. Unset: pi's own credentials, as turri's agents read them. */
  forget?: (provider: string) => Promise<void>;
}

/** How a provider is signed in to here, as the chat's model registry has it. */
function stateOf(ctx: ExtensionContext, provider: string): SignInState {
  const registry = ctx.modelRegistry;
  let usingOAuth = false;
  try {
    const model = registry.getAll().find((entry) => entry.provider === provider);
    usingOAuth = model !== undefined && registry.isUsingOAuth(model);
  } catch {
    /* a registry let go: as if signed in with no account */
  }
  return signInState(registry as unknown as SignInSource, provider, usingOAuth);
}

/** Whether pi has credentials for a provider here: a key, a sign-in, an AWS profile. */
function signedIn(ctx: ExtensionContext, provider: string): boolean {
  try {
    return ctx.modelRegistry.getProviderAuthStatus(provider).configured;
  } catch {
    return false;
  }
}

/** login's questions as the chat puts them: pi's selector, each choice its label and what it means. */
function chatQuestions(ctx: ExtensionContext): LoginQuestions {
  return {
    async choose(question, choices) {
      const lines = choices.map((choice) => (choice.detail !== undefined ? `${choice.label} - ${choice.detail}` : choice.label));
      const picked = await ctx.ui.select(question, lines);
      if (picked === undefined) return undefined;
      const at = lines.indexOf(picked);
      return at === -1 ? undefined : at;
    },
  };
}

export function registerLogin(pi: ExtensionAPI, options: LoginCommandOptions): void {
  const { cwd } = options;

  /** Sign in to one provider: the front end's dialog, or what to set. */
  const signInTo = async (provider: string, ctx: ExtensionContext, help?: string): Promise<void> => {
    if ((await options.signIn?.(provider)) === true) return;
    ctx.ui.notify(help ?? `To sign in to ${makerLabel(provider)}, set ${signInHint(provider)}.`, "info");
  };

  /** The sign-in pi keeps forgotten: the shell's key is what pi reads then - the chat's registry told. */
  const forget = async (provider: string, ctx: ExtensionContext): Promise<void> => {
    if (options.forget !== undefined) await options.forget(provider);
    else await (await installedModelRuntime(cwd)).logout(provider);
    await ctx.modelRegistry.refresh().catch(() => undefined);
  };

  /** A provider signed in to already: said how, and another way taken when the person asks for one. */
  const switchWay = async (state: SignInState, ctx: ExtensionContext): Promise<void> => {
    ctx.ui.notify(`${state.name}: signed in with ${state.how}.`, "info");
    const signIn = state.others.filter((way) => way.type !== "environment");
    const shell = state.others.find((way) => way.type === "environment");
    const choices = [
      { label: "Keep it", detail: state.how! },
      ...(options.signIn !== undefined && signIn.length > 0 ? [{ label: "Sign in another way", detail: signIn.map((way) => way.label.charAt(0).toLowerCase() + way.label.slice(1)).join(", or ") }] : []),
      ...(shell !== undefined ? [shell] : []),
    ];
    if (choices.length === 1) return;
    const chosen = await chatQuestions(ctx).choose(`Keep it, or sign in to ${state.name} another way?`, choices);
    if (chosen === undefined || chosen === 0) return;
    if (choices[chosen] === shell) {
      await forget(state.provider, ctx);
      ctx.ui.notify(`${state.name}: ${shell!.label.replace(/^Use /, "")} from your shell is used now.`, "info");
      return;
    }
    await options.signIn?.(state.provider);
  };

  pi.registerCommand("login", {
    description: "Choose the models this project runs on and sign in to them - /login <provider> signs in to one",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const provider = args.trim();
      if (provider !== "") {
        const state = stateOf(ctx, provider);
        return state.how !== undefined ? switchWay(state, ctx) : signInTo(provider, ctx);
      }
      let read: ModelCatalogue | undefined;
      const catalogue = async () => (read ??= await piModelCatalogue());
      const answer = await askLogin(chatQuestions(ctx), {}, loginContext(cwd, { catalogue }));
      if (answer === undefined) return;
      let models: ModelPair;
      let written = false;
      if ("keep" in answer) models = answer.models;
      else {
        const result = await initConfig(cwd, {
          ...("fromGlobal" in answer ? { models: answer.models, modelsFromGlobal: true } : { vendor: answer.vendor }),
          ...("bedrock" in answer && answer.bedrock !== undefined ? { bedrock: answer.bedrock } : {}),
          ...("vendor" in answer && answer.models !== undefined ? { models: answer.models } : {}),
          ...(read !== undefined ? { catalogue: read } : {}),
        });
        if (!result.written) {
          ctx.ui.notify(result.message.trim(), "error");
          return;
        }
        written = true;
        applyBedrockRegion(cwd);
        ctx.ui.notify(result.parts?.written.trim() ?? result.message.trim(), "info");
        // As the project reads them now: its own, or the global config's it follows.
        const { harness, coding } = projectModels(readProjectConfig(cwd));
        const now = harness?.model !== undefined && coding?.model !== undefined ? { harness: harness.model, coding: coding.model } : answer.models;
        if (now === undefined) return;
        models = now;
      }
      const states = providersOf(models).map((entry) => stateOf(ctx, entry));
      for (const state of states) if (state.how !== undefined) await switchWay(state, ctx);
      const missing = states.filter((state) => state.how === undefined).map((state) => state.provider);
      if (missing.length > 0) {
        // One dialog at a time: the first now, the rest named - each /login <provider> once this one is done.
        const [first, ...rest] = missing;
        if (rest.length > 0) ctx.ui.notify(`Then sign in to ${rest.map(makerLabel).join(" and ")} too: ${rest.map((entry) => `/login ${entry}`).join(", ")}.`, "info");
        await signInTo(first!, ctx, options.signIn === undefined ? signInHelp(models) : undefined);
      }
      // The chats on the models written - once signed in, so they can be reached; still signed out, the chat says so itself.
      if (written) {
        const said = await options.modelsWritten(ctx, { reachable: signedIn(ctx, models.harness.split("/")[0]!) });
        if (said !== undefined) ctx.ui.notify(said, "info");
      }
    },
  });
}
