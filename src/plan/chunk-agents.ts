import { type ToolDefinition, defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createExecutor, ask, BEGIN } from "../agent/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import {
  type NewSpec,
  MAX_SPECS_PER_JOB,
  type BuiltChange,
  TITLE_WORDS,
  TITLE_CHARS,
  type PlaceInput,
  type TitleGroup,
  type ChunkAgents,
  type GroupAnswer,
  type PlaceAnswer,
  type TitleAnswer,
} from "./chunk-answers.ts";
/** How often an answer that does not hold goes back to its agent before the plan falls back. */
const RETRIES = 2;

// ---------------------------------------------------------------------------------------------
// The agents.

export function groupPrompt(specs: NewSpec[], maxSpecs = MAX_SPECS_PER_JOB, built: BuiltChange[] = []): string {
  return formatPrompt("regenerate/chunk-plan-group", {
    maxSpecs: String(maxSpecs),
    titleWords: String(TITLE_WORDS),
    titleChars: String(TITLE_CHARS),
    again: specs.some((spec) => spec.again === true),
    specs: specs
      .map(
        (spec) =>
          `<functional spec number="${spec.number}"${spec.module !== undefined ? ` module="${spec.module}"` : ""} id="${spec.id ?? spec.number}"${spec.place !== undefined ? ` place="${spec.place}"` : ""}${spec.again === true ? ' again="true"' : ""}>\n${spec.text.trim()}\n</functional spec>`,
      )
      .join("\n"),
    built: built.length > 0,
    changes: built
      .map(
        (change) =>
          `<change number="${change.number}" kind="${change.kind}" what="${change.what}"${change.module !== undefined ? ` module="${change.module}"` : ""}${change.id !== undefined ? ` id="${change.id}"` : ""}>\n${change.text.trim()}\n</change>`,
      )
      .join("\n"),
  });
}

export function placePrompt(input: PlaceInput): string {
  return formatPrompt("regenerate/chunk-plan-place", {
    built: input.built,
    groups: input.groups
      .map((group) =>
        [
          // A title that is only its first functional spec's first line is not said twice.
          group.specs[0] !== undefined && group.specs[0].includes(group.title.trim().replace(/\.$/, ""))
            ? `<group number="${group.number}">`
            : `<group number="${group.number}" title="${group.title}">`,
          ...group.specs.map((spec) => `<functional spec>\n${spec.trim()}\n</functional spec>`),
          ...group.definitions.map((definition) => `<definition>\n${definition.trim()}\n</definition>`),
          "</group>",
        ].join("\n"),
      )
      .join("\n"),
    anyImplementationReqs: input.implementationReqs.length > 0,
    implementationReqs: input.implementationReqs
      .map((req) => `<implementation req number="${req.number}">\n${req.text.trim()}\n</implementation req>`)
      .join("\n"),
    anyTestReqs: input.testReqs.length > 0,
    testReqs: input.testReqs.map((req) => `<test req number="${req.number}">\n${req.text.trim()}\n</test req>`).join("\n"),
  });
}

export function titlePrompt(groups: TitleGroup[], track: "code" | "conformance"): string {
  return formatPrompt("regenerate/chunk-plan-title", {
    conformance: track === "conformance",
    titleWords: String(TITLE_WORDS),
    titleChars: String(TITLE_CHARS),
    changes: groups.some((group) => group.changes !== undefined),
    groups: groups
      .map((group) =>
        [
          `<group number="${group.number}">`,
          ...group.specs.map((spec) => `<functional spec>\n${spec.trim()}\n</functional spec>`),
          ...(group.changes ?? []).map((change) =>
            change.before !== undefined
              ? `<change kind="${change.kind}" what="${change.what}">\n<before>\n${change.before.trim()}\n</before>\n<now>\n${change.text.trim()}\n</now>\n</change>`
              : `<change kind="${change.kind}" what="${change.what}">\n${change.text.trim()}\n</change>`,
          ),
          "</group>",
        ].join("\n"),
      )
      .join("\n"),
  });
}

const TargetSchema = Type.Union([Type.Number(), Type.Literal("all"), Type.Literal("built")]);

/** Ask one step of an agent, and ask again with what was wrong, until it holds or the retries are spent. */
async function askStep<A>(options: {
  cwd: string;
  model?: string;
  label: string;
  task: string;
  tool: (take: (answer: A) => void) => ToolDefinition;
  check: (answer: A) => string[];
}): Promise<A | undefined> {
  let answer: A | undefined;
  const tool = options.tool((given) => (answer = given));
  const session = await createExecutor({
    cwd: options.cwd,
    customTools: [tool],
    tools: [tool.name],
    model: options.model,
    label: options.label,
    role: "planner",
    task: options.task,
    budget: { calls: 4, finish: [tool.name] },
  });
  try {
    await ask(session, BEGIN);
    for (let again = 0; again < RETRIES; again += 1) {
      if (answer !== undefined && options.check(answer).length === 0) return answer;
      const problems = answer === undefined ? [`You did not call ${tool.name}.`] : options.check(answer);
      answer = undefined;
      await ask(session, formatPrompt("agent/answer-does-not-hold", { problems: problems.join("\n- "), submit: tool.name }));
    }
    return answer;
  } finally {
    session.dispose();
  }
}

/** The chunking's agents, on a model - fresh for every plan. */
export function llmChunkAgents(options: { cwd: string; model?: string; label?: string }): ChunkAgents {
  const label = options.label ?? "queue planner";
  return {
    group: (specs, check, maxSpecs, built) =>
      askStep<GroupAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} grouping`,
        task: groupPrompt(specs, maxSpecs, built),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_groups",
            label: "Submit the groups",
            description: `The new functional specs in groups, in order: each group's functional spec numbers and a title of at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.`,
            executionMode: "sequential",
            parameters: Type.Object({
              groups: Type.Array(
                Type.Object({
                  specs: Type.Array(Type.Number()),
                  title: Type.String({ description: `What the group builds: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.` }),
                }),
              ),
              built: Type.Optional(
                Type.Array(Type.Object({ change: Type.Number(), to: Type.Union([Type.Number(), Type.Literal("first")]) }), {
                  description: 'Where each change to what is built goes: with a group, by its number, or "first" - a pulse of its own, before the new work.',
                }),
              ),
            }),
            async execute(_id, params) {
              take(params);
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
    place: (input, check) =>
      askStep<PlaceAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} placement`,
        task: placePrompt(input),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_placement",
            label: "Submit the placement",
            description: 'Where each new req goes: a group\'s number, "all", or "built".',
            executionMode: "sequential",
            parameters: Type.Object({
              implementation_reqs: Type.Array(Type.Object({ req: Type.Number(), to: TargetSchema })),
              test_reqs: Type.Array(Type.Object({ req: Type.Number(), to: TargetSchema })),
            }),
            async execute(_id, params) {
              const given = params;
              take({ implementationReqs: given.implementation_reqs, testReqs: given.test_reqs });
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
    title: (groups, check, track) =>
      askStep<TitleAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} titles`,
        task: titlePrompt(groups, track),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_titles",
            label: "Submit the titles",
            description: `A title for every group, by its number: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters each.`,
            executionMode: "sequential",
            parameters: Type.Object({
              titles: Type.Array(
                Type.Object({
                  group: Type.Number(),
                  title: Type.String({
                    description: `What the group's pulse ${track === "conformance" ? "tests" : "builds"}: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.`,
                  }),
                }),
              ),
            }),
            async execute(_id, params) {
              take(params);
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
  };
}
