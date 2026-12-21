import { existsSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, globalConfigFile, projectModels, readConfigFile, shownGlobalConfigFile, type ModelPair } from "../project/index.ts";
import {
  BEDROCK_IN_REGION,
  bedrockDefaultModels,
  bedrockMakers,
  bedrockModels,
  bedrockModelsIn,
  bedrockRegionOf,
  priced,
  VENDORS,
  type BedrockChoice,
  type BedrockMaker,
  type Vendor,
} from "./init-config.ts";
import type { ModelCatalogue } from "./model-check.ts";

/**
 * login's questions: which models a project - or the person's global config - runs on, asked the same way by `turri
 * login` at a terminal and by `/login` in the chat, so the two never drift apart. The front end says how a question is
 * put (`LoginQuestions`); what is asked, in what order, and what each answer means are here.
 *
 * A file that names its models already is offered to keep them, signing in to their providers alone. Otherwise - or to
 * choose others - the global config's pair, when it names both, is offered first: taken, the project names none of its
 * own and follows the global config. Then each vendor's pair, and for Amazon Bedrock whose models, where, and which two.
 * What was given - a flag of `turri login` - is not asked.
 */

/** One answer a question offers: what it is, and what it means - shown beside it, muted. */
export interface LoginChoice {
  label: string;
  detail?: string;
}

/** How a front end puts login's questions: one choice of several, its index - the first the one offered - or undefined when left. */
export interface LoginQuestions {
  choose(question: string, choices: LoginChoice[]): Promise<number | undefined>;
}

/** What was given, not asked: `turri login`'s flags. */
export interface LoginGiven {
  vendor?: Vendor;
  maker?: BedrockMaker;
  region?: string;
}

/** What the questions are asked about. */
export interface LoginContext {
  /** The models the file already names, its own - offered to keep. */
  current?: ModelPair;
  /** The global config's pair, offered first - none when it is the global config being written. */
  global?: ModelPair;
  /** pi's catalogue, read once and only when a question needs it. */
  catalogue: () => Promise<ModelCatalogue>;
}

/** What was chosen: the models kept as they are, the global config's, or a vendor's - for Bedrock, whose, where and which two. */
export type LoginAnswer =
  { keep: true; models: ModelPair } | { fromGlobal: true; models: ModelPair } | { vendor: Vendor; bedrock?: BedrockChoice; models?: ModelPair };

/** A model choice as the questions show it: without amazon-bedrock/ - its id says where it is served. */
const shown = (modelId: string) => modelId.replace(/^amazon-bedrock\//, "");

/** A pair, as a choice says it. */
const pairText = (models: ModelPair) => `${shown(models.harness)} to talk to, ${shown(models.coding)} to code`;

/** The models a config file names itself - none unless it names both, or there is no such file or it does not parse. */
export function modelsNamedIn(path: string): ModelPair | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const { harness, coding } = projectModels(readConfigFile(path));
    return harness?.model !== undefined && coding?.model !== undefined ? { harness: harness.model, coding: coding.model } : undefined;
  } catch {
    return undefined;
  }
}

/** The context login asks in, for a project folder - or, `global`, the person's global config. */
export function loginContext(dir: string, options: { global?: boolean; catalogue: () => Promise<ModelCatalogue> }): LoginContext {
  const current = modelsNamedIn(options.global === true ? globalConfigFile() : join(dir, CONFIG_FILE));
  const global = options.global === true ? undefined : modelsNamedIn(globalConfigFile());
  return { ...(current !== undefined ? { current } : {}), ...(global !== undefined ? { global } : {}), catalogue: options.catalogue };
}

/** The vendors' list: the global pair first when there is one, then each vendor's pair. */
function vendorChoices(global: ModelPair | undefined): LoginChoice[] {
  const names = Object.keys(VENDORS) as Vendor[];
  return [
    ...(global !== undefined ? [{ label: "Your global models", detail: `${pairText(global)} - from ${shownGlobalConfigFile()}, followed as it changes` }] : []),
    ...names.map((name) => {
      const { label, harness, coding } = VENDORS[name];
      const bare = (modelId: string) => modelId.split("/")[1]!;
      const detail =
        name === "amazon-bedrock"
          ? "Anthropic's, OpenAI's, xAI's, Meta's... models on AWS"
          : name === "claude-code"
            ? `your Claude Pro or Max, through Claude Code - ${bare(harness)} to talk to, ${bare(coding)} to code`
            : `${name === "other" ? "a mix - " : ""}${bare(harness)} to talk to, ${bare(coding)} to code`;
      return { label, detail };
    }),
  ];
}

/**
 * Ask which models to run on, as the module's doc says: what is given not asked. Undefined when a question was left -
 * nothing chosen, nothing to write.
 */
export async function askLogin(ask: LoginQuestions, given: LoginGiven, context: LoginContext): Promise<LoginAnswer | undefined> {
  const nothingGiven = given.vendor === undefined && given.maker === undefined && given.region === undefined;
  if (context.current !== undefined && nothingGiven) {
    const kept = await ask.choose("This config already names its models. Keep them?", [
      { label: "Keep them", detail: `${pairText(context.current)} - and sign in to their providers` },
      { label: "Choose other models", detail: "the two model lines are written again, every other setting left as it is" },
    ]);
    if (kept === undefined) return undefined;
    if (kept === 0) return { keep: true, models: context.current };
  }
  let vendor = given.vendor;
  if (vendor === undefined) {
    const global = nothingGiven ? context.global : undefined;
    const names = Object.keys(VENDORS) as Vendor[];
    const chosen = await ask.choose("Which models do you use?", vendorChoices(global));
    if (chosen === undefined) return undefined;
    if (global !== undefined && chosen === 0) return { fromGlobal: true, models: global };
    vendor = names[chosen - (global !== undefined ? 1 : 0)]!;
  }
  if (vendor !== "amazon-bedrock") return { vendor };
  const known = await context.catalogue();
  const makers = bedrockMakers(known);
  let maker = given.maker;
  if (maker === undefined) {
    const chosen = await ask.choose(
      "Whose models, on Amazon Bedrock?",
      makers.map((offer) => {
        const own = offer.maker === "anthropic" || offer.maker === "openai" ? bedrockModels({ maker: offer.maker, region: "global" }) : undefined;
        const id = (modelId: string) => modelId.split(".").slice(2).join(".");
        return { label: offer.label, detail: own !== undefined ? `${id(own.harness)} to talk to, ${id(own.coding)} to code` : offer.regions.join(", ") };
      }),
    );
    if (chosen === undefined) return undefined;
    maker = makers[chosen]!.maker;
  }
  const regions = makers.find((offer) => offer.maker === maker)?.regions ?? [];
  let region = given.region !== undefined ? bedrockRegionOf(maker, given.region, known) : undefined;
  if (region === undefined) {
    const chosen = await ask.choose(
      "Which region?",
      regions.map((entry) => ({
        label: entry,
        ...(entry === "global" ? { detail: "wherever Bedrock has room" } : entry === BEDROCK_IN_REGION ? { detail: "the AWS region it is called in" } : {}),
      })),
    );
    if (chosen === undefined) return undefined;
    region = regions[chosen]!;
  }
  const bedrock = { maker, region };
  const offered = bedrockDefaultModels(known, bedrock);
  const models = bedrockModelsIn(known, bedrock);
  if (offered === undefined || models.length < 2) return { vendor, bedrock };
  const which = await ask.choose("Which models?", [{ label: "These two", detail: pairText(offered) }, { label: "Choose others" }]);
  if (which === undefined) return undefined;
  if (which === 0) return { vendor, bedrock };
  /** A model of the maker's there, the one offered first. */
  const pick = async (question: string, first: string): Promise<string | undefined> => {
    const ordered = [...models].sort((a, b) => Number(`amazon-bedrock/${b.id}` === first) - Number(`amazon-bedrock/${a.id}` === first));
    const chosen = await ask.choose(
      question,
      ordered.map((model) => ({ label: model.id, detail: priced(model) })),
    );
    return chosen === undefined ? undefined : `amazon-bedrock/${ordered[chosen]!.id}`;
  };
  const harness = await pick("The model you talk to - it writes the memento and plans the work", offered.harness);
  if (harness === undefined) return undefined;
  const coding = await pick("The model that writes the code - a smaller, cheaper one", offered.coding);
  if (coding === undefined) return undefined;
  return { vendor, bedrock, models: { harness, coding, ...(harness === offered.harness ? { strong: offered.strong } : {}) } };
}

/** The providers a pair of models is called through: provider/model-id's provider, each once. */
export function providersOf(models: ModelPair): string[] {
  return [
    ...new Set([models.harness, models.coding].map((modelId) => modelId.slice(0, Math.max(0, modelId.indexOf("/")))).filter((provider) => provider !== "")),
  ];
}
