import { workDiff, diffSinceSnapshot, workSnapshot } from "../codebase/index.ts";
import { record } from "../ledger/index.ts";
import { describeAccounts, recordNote, type WorkLedger } from "../workbench/index.ts";
import { ARBITER_AFTER, arbitrateReview, dismissedNote, type ArbiterOptions, type ArbiterRuling, type ReviewedProblem } from "./arbiter.ts";

/** The arbiter sees original findings. The agent answers only upheld findings, and the reviewer learns which were dismissed. */
export class ReviewHistory<P extends ReviewedProblem> {
  readonly #rounds: P[][] = [];
  #seen?: string;
  #letGo: P[] = [];
  #waived?: P[];
  #earlier?: P[];
  get count() {
    return this.#rounds.length;
  }
  get waived() {
    return this.#waived;
  }
  get earlier() {
    return this.#earlier;
  }

  prepare(dir: string, changed: string[], work?: WorkLedger, whole?: string) {
    const account = describeAccounts(work?.take() ?? [], this.#earlier);
    const diff = this.#seen === undefined ? (whole ?? workDiff(dir)) : diffSinceSnapshot(dir, this.#seen);
    const request = { diff, changed, account, earlier: this.#earlier, letGo: this.#letGo };
    this.#seen = workSnapshot(dir);
    this.#letGo = [];
    return request;
  }

  async assess(
    original: P[],
    kind: "unit" | "conformance",
    stage: (message: string) => void,
    brief: () => Omit<ArbiterOptions<P>, "history" | "problems">,
  ): Promise<P[] | undefined> {
    const problems = this.count < ARBITER_AFTER ? original : await this.weigh(original, kind, stage, brief);
    if (!problems) return undefined;
    this.#rounds.push(original);
    this.#earlier = problems;
    return problems;
  }

  private async weigh(
    original: P[],
    kind: "unit" | "conformance",
    stage: (message: string) => void,
    brief: () => Omit<ArbiterOptions<P>, "history" | "problems">,
  ) {
    const number = this.count + 1;
    const unit = kind === "unit";
    stage(`the review sent the ${unit ? "work" : "tests"} back ${number === 1 ? "once" : `${number} times`} - the arbiter weighs what it found`);
    const options = brief();
    const ruling = await arbitrateReview({ ...options, problems: original, history: this.#rounds });
    if (!ruling) return original;
    this.rememberRuling(ruling, kind, options);
    if (!ruling.upheld.length) {
      stage(`the arbiter approved the ${unit ? "code and its unit tests" : "tests"} as they are - what the review still raised is let go, and in the notes`);
      return undefined;
    }
    const problems = ruling.upheld.map((entry) => entry.problem);
    stage(
      `the arbiter upheld ${problems.length} of the review's ${original.length} problem${original.length === 1 ? "" : "s"} - the ${unit ? "coding" : "conformance"} agent fixes ${problems.length === 1 ? "it" : "those"}`,
    );
    return problems;
  }

  private rememberRuling(ruling: ArbiterRuling<P>, kind: "unit" | "conformance", options: Pick<ArbiterOptions<P>, "label" | "workdir">) {
    if (kind === "unit") record({ kind: "arbiter.ruling", upheld: ruling.upheld.length, dismissed: ruling.dismissed.length });
    this.#letGo = ruling.dismissed.map((entry) => entry.problem);
    this.#waived = [...(this.#waived ?? []), ...this.#letGo];
    if (this.#letGo.length)
      recordNote(options.workdir, "pitfalls", dismissedNote(ruling, `${kind} test`), kind === "unit" ? `${options.label}s` : options.label);
  }
}

export function reviewSummary(problems: ReviewedProblem[]): string {
  return problems
    .map((problem) => `${problem.file}${problem.test ? ` ${problem.test}` : ""}: ${problem.what.trim()}`)
    .join("; ")
    .slice(0, 600);
}
