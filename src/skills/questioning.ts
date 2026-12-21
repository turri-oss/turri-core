import { formatPrompt } from "../prompts/index.ts";

/**
 * How many questions an interview may put to the person in each phase it caps, and how broad each is - the
 * questioning level, the first thing a skill with `metadata.questioning` asks. Light, medium and thorough cap each such
 * phase at 3, 5 and 10 questions; best judgement leaves it to the agent, which says when it has asked enough. Every
 * level covers the same ground: fewer questions are broader ones, and what they leave open the agent decides itself.
 * The level limits the questions, never the memento changes. The phase's closing confirmation, asked with
 * `confirms_phase`, is never counted.
 */

export interface QuestioningLevel {
  name: string;
  /** Questions a capped phase may ask; none for best judgement. */
  cap?: number;
  /** As the person is offered it. */
  option: string;
  /** How broad each question is, as the agent is told. */
  breadth: string;
}

export const QUESTIONING_LEVELS: QuestioningLevel[] = [
  {
    name: "light",
    cap: 3,
    option: "Light - at most 3 broad questions a phase, turri decides the details",
    breadth: formatPrompt("questioning/light"),
  },
  {
    name: "medium",
    cap: 5,
    option: "Medium - at most 5 questions a phase, each a feature or topic",
    breadth: formatPrompt("questioning/medium"),
  },
  {
    name: "thorough",
    cap: 10,
    option: "Thorough - at most 10 narrow questions a phase, edge cases included",
    breadth: formatPrompt("questioning/thorough"),
  },
  {
    name: "best judgement",
    option: "Best judgement - turri decides how much each phase asks",
    breadth: formatPrompt("questioning/best-judgement"),
  },
];

const BEST_JUDGEMENT = QUESTIONING_LEVELS.at(-1)!;

/** The level an answer picks: by its name, wherever it is in the answer; anything else is best judgement. */
export function levelOf(answer: string): QuestioningLevel {
  const said = answer.toLowerCase();
  return (
    QUESTIONING_LEVELS.find((level) => said.startsWith(level.name)) ??
    QUESTIONING_LEVELS.find((level) => said.includes(level.name.split(" ")[0]!)) ??
    BEST_JUDGEMENT
  );
}

/** The question the harness puts first, and what the person reads above it. */
export function questioningQuestion(phases: string[]): { question: string; options: string[]; context: string } {
  const named = phases.length === 1 ? `the ${phases[0]} phase` : `the ${phases.slice(0, -1).join(", ")} and ${phases.at(-1)} phases`;
  return {
    question: `How many questions should I ask you in ${named}?`,
    options: QUESTIONING_LEVELS.map((level) => level.option),
    context:
      `Light, medium and thorough cap ${phases.length === 1 ? named : `each of ${named}`} at 3, 5 and 10 questions - broader with fewer, so every level ` +
      "covers the same ground, only in less or more depth. What the questions leave open, turri decides itself and " +
      "says what it chose. With best judgement, turri asks as much as it judges each phase needs. Each phase still " +
      "ends with your confirmation of its summary.",
  };
}

/** What a resumed run picks up: the level, and how far each phase's questions went. */
export interface QuestioningState {
  level: string;
  asked: Record<string, number>;
  /** Phases whose questions are over. */
  over: string[];
}

export interface Questioning {
  level: QuestioningLevel;
  /** The phase now running. */
  enter(phase: string): void;
  /** Why a question may not be asked now, or undefined when it may. */
  refusal(confirmsPhase: boolean): string | undefined;
  /** A question was answered. */
  answered(confirmsPhase: boolean): void;
  /** The agent ends this phase's questions itself; what to tell it. */
  end(): string;
  /** What the agent is told of the level as a phase starts. */
  note(phase: string, first: boolean): string | undefined;
  state(): QuestioningState;
}

export function createQuestioning(options: {
  level: QuestioningLevel;
  /** The phases the level caps. */
  phases: string[];
  from?: QuestioningState;
  /** Called whenever the state changes, to keep it for a resume. */
  onChange?: (state: QuestioningState) => void;
}): Questioning {
  const { level, phases } = options;
  const asked: Record<string, number> = { ...(options.from?.asked ?? {}) };
  const over = new Set(options.from?.over ?? []);
  let phase = "";
  const capped = () => phases.includes(phase);
  const state = (): QuestioningState => ({ level: level.name, asked: { ...asked }, over: [...over] });
  const changed = () => options.onChange?.(state());
  const decideTheRest = formatPrompt("questioning/decide-the-rest");

  return {
    level,
    enter(next) {
      phase = next;
    },
    refusal(confirmsPhase) {
      if (!capped() || confirmsPhase || !over.has(phase)) return undefined;
      const why =
        level.cap !== undefined && (asked[phase] ?? 0) >= level.cap
          ? `${level.name} questioning allows ${level.cap} questions in the ${phase} phase, and all ${level.cap} are asked`
          : `you ended the ${phase} phase's questions`;
      return `This question was not asked: ${why}. ${decideTheRest} Only the phase's closing confirmation, with confirms_phase, may still be asked.`;
    },
    answered(confirmsPhase) {
      if (!capped() || confirmsPhase) return;
      asked[phase] = (asked[phase] ?? 0) + 1;
      if (level.cap !== undefined && asked[phase]! >= level.cap) over.add(phase);
      changed();
    },
    end() {
      if (!capped()) return `The ${phase} phase's questions are not capped: ask what it needs.`;
      over.add(phase);
      changed();
      return `The ${phase} phase's questions are over. ${decideTheRest} End the phase with its summary and its confirmation, asked with confirms_phase.`;
    },
    note(next, first) {
      const capped = phases.includes(next);
      if (!capped && !first) return undefined;
      return formatPrompt("questioning/note", {
        level: level.name,
        first,
        capped,
        hasCap: level.cap !== undefined,
        cap: String(level.cap ?? ""),
        breadth: level.breadth,
        phases: phases.join(" and "),
      });
    },
    state,
  };
}
