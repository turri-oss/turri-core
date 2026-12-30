# Development

This is turri's core, the package `@turri-dev/core`: turri without its terminal UI and its command line, which are turri's CLI's and build on it - see [the core](core.md).

```bash
npm run check       # local equivalent of the main CI job
npm run check:full  # includes the packed consumer check too
npm run lint        # ESLint, with type-aware rules for source and Vitest
npm run complexity  # rank production functions above the limits
npm run complexity:check # check for regressions and stale allowances
npm run test:architecture # only the architecture checks
npm run typecheck   # strict checks for source, tests and Vitest configuration
npm run format      # apply the pinned Prettier version to TypeScript
npm run format:check # check formatting without writing
npm run api:check   # build and compare each public declaration report in api/
npm run test:package # exercise the consumer contract
npm test            # the whole suite, about a minute
```

`npm run check` stops at the first failure: Prettier, TypeScript, ESLint, complexity, API reports, consumer import boundaries, then Vitest (including architecture). `npm run check:full` follows that with the packed consumer contract, reusing the build from `api:check`. Neither command calls a model or runs mutation testing.

Prettier owns layout. ESLint checks for mistakes such as duplicate imports, unreachable code, unhandled promises and unnecessary type assertions. Run `npm run lint` from the repository root; warnings also fail the check. The scripts and packed consumer fixtures get syntax checks without loading the test TypeScript project.

`npm run typecheck:src` checks the core alone. `npm run typecheck:tests` (also `npm run typecheck`) includes all of `src/` alongside the Vitest suites and configuration in one compiler pass. The `.mts` consumers in `tests/contracts/` are checked against the packed package by `npm run test:package`. The build still emits only `src/`.

The suite runs the projects' testing scripts on this machine, as turri does. The fixture scripts stage each run in a folder of their own, as test files running side by side would otherwise share one.

`.github/workflows/test.yml` checks pull requests and pushes to `main`. It runs the packed consumer on the minimum supported Node (22.19), and the source checks and suite on Node 24. `.github/workflows/commits.yml` checks that a pull request's commits are Conventional Commits with no fixup or merge commit. See [contributing](../CONTRIBUTING.md).

## Complexity

`npm run complexity` ranks functions in `src/` by SonarJS cognitive complexity. The limits are **100 lines**, **20 cyclomatic**, **15 cognitive**, **4 levels of nesting** and **5 parameters**. Lines include nested functions but exclude blanks and comment-only lines. The other measurements belong to each function separately. Tests are outside these limits.

`complexity-baseline.json` records only the metrics that exceed their limits. A function with 120 lines and otherwise ordinary scores may stay at 120 lines, but it cannot grow to 121 or exceed another limit. Improvements never offset regressions elsewhere.

1. Run `npm run complexity:check`. A regression names the function, metric, measured value and allowance. Simplify the behaviour that made the score go up.
2. After improving or removing an over-limit function, run `npm run complexity:update`. It refuses increases and only lowers or removes allowances. Include the smaller baseline in the same change. CI fails on stale allowances too.
3. Names use the repository-relative path and enclosing functions, not line numbers. A move or rename is a new function. Repeated anonymous callbacks with the same label are numbered in source order; prefer a meaningful name when they become hard to tell apart.

## Mutation testing

`npm run mutation` runs [Stryker](https://stryker-mutator.io) over the core of regeneration - the parts in `stryker.config.mjs` - one part at a time, each part's report in `reports/mutation/<part>/`. A part with a report is skipped, so a run that is stopped goes on from the part it was in; `npm run mutation -- <part>` runs one again, and `npm run mutation -- --summary` sums up the reports there are. It takes hours: each part runs the suite once to find which tests reach which mutant (`vitest.stryker.config.ts`, the suite without the files that run real commands behind the sandbox), then each mutant against those tests. `scripts/mutation.mjs` sets two things in Stryker's vitest runner the suite needs - forked workers, and a test-name filter that matches vitest 5's names - again after every `npm install`.

The `mutation` workflow (`.github/workflows/mutation.yml`) runs it on GitHub, started by hand: Actions, mutation, Run workflow. It takes the parts to run, space-separated (empty for every part), each a job of its own side by side, on four cores (`TURRI_MUTATION_CONCURRENCY`; six here). Each part's `mutation.html` and `mutation.json` are uploaded as an artifact, `mutation-<part>`, and summed up on the run's page. Stryker's incremental file is cached from run to run, so a run tests again only the mutants whose code or tests changed; tick `fresh` to test every one again.

There is no `turri` command here: to try a change in the chat, or with `turri parse`, `turri regenerate --dry-run` and the rest, run turri's CLI on this clone. `npm link` here, `npm link @turri-dev/core` in turri's clone, and start `turri` with `NODE_OPTIONS=--conditions=turri-source`: the CLI then runs the core's sources, unbuilt, and an edit here takes effect at its next start ([importing the core](core.md#importing-the-core)).

The package on npm is built: `npm run build` compiles `src/` into `dist/`, file for file, rewriting runtime imports to `.js`, emitting declarations and copying assets. `npm pack` and `npm publish` run it first. Consumers import only the [named entries](core.md#importing-the-core); the manifest selects declarations and ESM from `dist/`, or a linked clone's TypeScript under `turri-source`.

An intentional change to a public signature comes with its `api/*.api.md` diff. Run `npm run api:report` to regenerate the reports and review the affected entries. CI uses `npm run api:check` to compare without approving changes.

The TypeScript consumer uses `strict`, `module: NodeNext` and `skipLibCheck: true`. pi 1.10.0's generated provider declarations import JSON without the import attributes NodeNext checks; `skipLibCheck` skips those dependency diagnostics. The consumer's own calls and the types it reads from the core are still checked.

`npm run test:package` installs the tarball with the locked dependencies in a temporary consumer, typechecks it and opens a chat through the shared pi peer. To check literal imports in a checkout of either consumer, run `node scripts/check-consumer-imports.mjs ../turri-cli/src ../turri-app/engine`. A relative import into the core also crosses the boundary.

## Publishing

`.github/workflows/publish.yml` publishes `@turri-dev/core` after its checks pass:

- every push or merge into `main` publishes a prerelease under the `next` dist-tag - the patch after the `latest` on npm, with the commit's sha: `0.1.2-next.<sha>`. `latest` is not touched; `npm install @turri-dev/core@next` gets it.
- a GitHub Release tagged `vX.Y.Z`, published by hand, publishes `X.Y.Z` as `latest` (or under `next`, if the release is marked a pre-release). The tag is the version: it is set in the runner and never committed, so `package.json`'s version on `main` is stale by design.

A release on `latest` is posted in the Discord channel once npm has it, as turri's CLI's are, with the organisation's secret `DISCORD_RELEASE_WEBHOOK` - without it the job says so and passes. Run by hand from the Actions tab with a release's tag, `publish.yml` announces that release again and does nothing else.

The workflow signs in to npm with npm's trusted publishing (OIDC), not a token: the settings of `@turri-dev/core` on npmjs.com trust the repository it runs in, the workflow `publish.yml` and the environment `npm`, and `package.json`'s `repository` names that same repository, or npm refuses the provenance. Renaming the workflow file breaks it.

## Layout

`src/` is organised into 26 layered internal libraries, with zero loose `.ts` files at `src/` root. Every library (except `src/api/`) exposes an explicit named `index.ts` contract (no `export *` barrels), every `src/api/*.ts` entry is a pure export manifest with no inline code, and cross-library imports go strictly downward through `../<library>/index.ts`, checked by `tests/architecture/boundary.test.ts`. Import a name from the library that owns it - only `src/api/` re-exports another library's names. When two libraries need the same behaviour, give it one owner below both callers. For example, `models` chooses and checks the models, while `initConfig` and `openProject` both use the config writer in `project/config-template.ts`.

| path | layer | what it is |
|---|---|---|
| `src/system/` | 0 | this machine and the core's own runtime: `PACKAGE_ROOT` and core version (`environment.ts`), process and `PATH` lookup (`process.ts`), OS system paths (`machine-paths.ts`), machine toolchain probing (`toolchains.ts`), and Node / check verdicts (`checks.ts`) |
| `src/plain/` | 0 | the [\*\*\*plain](https://plainlang.org/docs/) parser - see [parser](parser.md) - standard library catalogue (`catalogue.ts`), diff placement (`diff-where.ts`) and `highlight.ts` (`plain.tmLanguage.json`) |
| `src/prompts/` | 0 | the `genome/prompts/` template engine (`prompts.ts`), `genome/rules/` authoring rules loader (`rules.ts`) and the machine toolchains prompt block (`toolchains-prompt.ts`) |
| `src/project/` | 0 | a project on disk: paths, `build-into:` places, `config.turri.yaml` and settings (`config.ts`, `config-edit.ts`, `config-template.ts`), `openProject` (`open-project.ts`), `TurriError` (`errors.ts`), saved chat records (`chat-records.ts`), `AGENTS.md` discovery, `base` chains (`requires-chain.ts`), testing script discovery (`test-script-files.ts`, `testing-steps.ts`), project toolchains (`project-toolchains.ts`), module checks (`plain-check.ts`, `module-check.ts`) and `plainGraph` (`plain-graph.ts`) |
| `src/context/` | 0 | ambient execution context and redaction: client identity (`client.ts`), chat scope (`chat-scope.ts`), live job activity and stop signals (`activity.ts`), transient pulse scratch tracking (`pulse-files.ts`) and secret masking (`masking.ts`) |
| `src/ledger/` | 0 | persistent observability logs on disk: the `.turri/ledger/*.jsonl` event ledger (`ledger.ts`) and `.turri/debug/` per-agent session transcripts (`debug-log.ts`) - see [the ledger](using.md#the-ledger) |
| `src/sandbox/` | 1 | the OS sandbox (`os-sandbox.ts`), host process-group runner (`shell.ts`), command check (`command-check.ts`), agent environment (`agent-env.ts`), credentials, post-command audit (`audit.ts`), confined shell (`agent-shell.ts`), environment and sandbox-gap errors (`environment-error.ts`), conversation writes and project tooling paths - see [sandbox](sandbox.md) |
| `src/codebase/` | 1 | generated codebases on disk: codebase file listing and digests (`code-files.ts`, `codebase.ts`), `.turri-codemap.json` (`code-map.ts`), `.turri.json` build records (`records.ts`), `.turri-base.json` seeding (`base-folder.ts`), `.plaingit` lineage (`lineage.ts`), `base` chain code inheritance (`requires.ts`) and commit archive export (`export.ts`) |
| `src/models/` | 1 | vendors, Amazon Bedrock regions (`bedrock-region.ts`), pi's model catalogue (`model-check.ts`, `installed-providers.ts`), `initConfig` (`init-config.ts`), model name resolution (`model-names.ts`), sign-in and login (`sign-in.ts`, `login.ts`) |
| `src/doctor/` | 1 | `doctor` readiness checks across this machine, the OS sandbox, a project's config/toolchains/scripts and its models (`doctor-checks.ts`, `setup.ts` loaded dynamically so `/system` loads no pi at import time) |
| `src/agent/` | 1 | [pi](https://pi.dev) session factories (`pi.ts`), caching, compaction triggers, turn-liveness timing, `AskUser` (`ask.ts`), and confined pi file/shell/web/service/tooling tools (`confine.ts`, `outputs.ts`, `web.ts`, `services.ts`, `plain-files.ts`, `self-invocation.ts`, `tooling-tools.ts`, `environment-error-tool.ts`) |
| `src/profiles/` | 1 | the standard and minimal coding and conformance profiles: tool sets, task and correction prompts and notes policy. The work loop pins one profile per pulse. |
| `src/workbench/` | 1 | the pulse working-agent workbench: running testing scripts (`test-scripts.ts`), preserving test suites (`testing.ts`), `my_diff` and `can_it_fail` (`self-check.ts`), `submit_work` (`submit-work.ts`), `.turri-notes.md` working notes (`notes.ts`) and role compaction prompts (`compaction.ts`) |
| `src/plan/` | 2 | serialising and diffing trees into memento steps (`plain-steps.ts`, `change-view.ts`), drift (`drift.ts`), pure renames (`renames.ts`), scenario labels (`test-kinds.ts`), job cases (`cases.ts`) and the pulse chunk planner (`chunk-plan.ts`) |
| `src/review/` | 2 | code and conformance reviewers (`unit-review.ts`, `conformance-review.ts`) and the review arbiter (`arbiter.ts`) |
| `src/healing/` | 2 | failure healers: the stuck-failure debugger (`debugger.ts`), double-failure root-cause diagnosis (`diagnose.ts`) and unattended testing-script repair (`script-repair.ts`) |
| `src/regenerate/` | 2 | regenerating a \*\*\*plain diff into code and unit tests (`regenerate.ts`), coder prompt (`prompt.ts`), mid-turn steering (`steering.ts`), take-out (`take-out.ts`), unit gate, linked memento resources (`resources.ts`), workspace and stop reports |
| `src/conformance/` | 2 | black-box conformance and acceptance test generation (`conformance.ts`), `conform` job runner (`conform.ts`), suite placement and verification boundaries (`tests-folder.ts`, `verification.ts`) and `report_spec_conflict` (`spec-conflict.ts`) |
| `src/skills/` | 2 | gated `SKILL.md` parser (`skill.ts`), skill discovery (`skills.ts`), questioning protocol, skill tools, independent judge quorum (`judge.ts`), live memento reviewer (`live-review.ts`), LangGraph compiler (`graph.ts`) and `runSkill()` (`genome.ts`) |
| `src/pulses/` | 2 | background jobs and lanes (`jobs.ts`, `lanes.ts`, `job-log.ts`, `job-panel.ts`), failure reports and job diagnosis (`failure-reports.ts`, `diagnose-job.ts`), ledger pulse views (`ledger-view.ts`), headless run reports (`run-report.ts`), the work loop (`loop.ts`, `loop-types.ts`, `loop-chain.ts`, `loop-describe.ts`, `loop-runners.ts`), standing (`standing.ts`), memento map (`memento-map.ts`), preview (`preview.ts`) and `work` (`work.ts`) |
| `src/launch/` | 2 | launching built commits (`launch.ts`), the launch track (`launch-track.ts`), the launch agent (`launch-agent.ts`), launch tools (`launch-tools.ts`), standalone `launchModule` (`launch-module.ts`) and session `launch-after-pulse` tracking (`launch-session.ts`) - see [launch](launch.md) |
| `src/capture/` | 2 | [capture](capture.md): `/capture`'s checks, the project it writes and its config (`capture.ts`), the Tree-sitter codebase map (`map.ts`), pieces (`pieces.ts`), progress and coverage (`progress.ts`), and writer `subagent`s (`subagent.ts`) |
| `src/sentinel/` | 3 | [the sentinel](sentinel.md): notices (`notice.ts`), sentinel tools and briefing (`sentinel.ts`), and manual sentinel checks (`sentinel-check.ts`) |
| `src/chat/` | 3 | the session's [chats](chats.md) (`chats.ts`, `chat-entries.ts`, `chat-model.ts`, `chat-context.ts`, `events.ts`, `spending.ts`), sentinel chat wiring (`sentinel-chat.ts`), background skill delivery and 5-minute pulse checkpoints (`background-skills.ts`, `pulse-checkpoint.ts`), live settings (`settings.ts`), chat tools, slash commands and `createTurriCore` (`extension.ts`, `chat-*.ts`) |
| `src/session/` | 3 | `createTurri` (`session.ts`): the one session every front end opens - its `Frontend`, typed event stream and controllers - over `createTurriCore` |
| `src/api/` | 3 | the five public entries - `session.ts` (`.`), `plain.ts`, `project.ts`, `models.ts`, `system.ts` - each a pure list of named exports, reported in `api/` |
| `tests/architecture/` | - | library boundaries (`boundary.test.ts`), terminal separation (`terminal.test.ts`), isolated imports (`module-load.test.ts`) and test ownership (`test-layout.test.ts`) |
| `genome/` | - | what turri knows and can do: `genome/skills/`, the skill library, `genome/rules/`, the \*\*\*plain authoring rules, and `genome/prompts/`, what turri's agents are told |

### Reading a regeneration from start to finish

Start with `session/contracts.ts` for what a front end can ask and observe. `session/session.ts` wires those operations to the core. `session-watch.ts` owns the timers that refresh the map and project files; `session-events.ts` delivers events, `dialogs.ts` adapts the host's questions and `session-skills.ts` runs skills outside chats.

| Question | Where to read |
| --- | --- |
| How does a chat start work? | `chat/extension.ts` registers the tools. `chats.ts` routes work between chats; `chat-contracts.ts` defines the host and driver interfaces, `chat-lifecycle.ts` handles opening and interruption. `cultivate.ts` runs a skill or delegates to `background-runner.ts`. |
| Which settings apply? | `project/config.ts` resolves precedence. `config-files.ts` finds and migrates files, `config-module.ts` selects and pins a module, `config-read.ts` decodes YAML against `config-schema.ts`, `config-models.ts` resolves roles and `config-diagnostics.ts` explains invalid settings. |
| What needs building? | `pulses/loop.ts` owns the registry of tracked modules and the one-at-a-time tick. `loop-state.ts` defines the state and reads records, `loop-conformance.ts` selects tests, `loop-drift.ts` reports differences without scheduling and `loop-status.ts` projects live state into rows and map entries. |
| Who decides what runs next? | `pulses/loop-planning.ts` checks prerequisites, reconciles running work and requests a plan. `plan/chunk-plan.ts` groups changes. `chunk-agents.ts` asks models, `chunk-answers.ts` validates their answers and `chunk-draft.ts` checks the complete draft before turning it into steps. |
| What happens during a pulse? | `pulses/loop-jobs.ts` starts and settles a pulse, including rollback and halts. `pulses/jobs.ts` holds the lanes and run slot across attempts. `pulses/job-attempts.ts` handles retries, diagnosis and testing script repairs. `agent/pi.ts` drives each agent. `turn-clock.ts` tracks deadlines, `turn-state.ts` tracks identity and stops, `tool-guard.ts` limits repeated calls, `provider-payload.ts` adapts requests and `compaction.ts` manages context. |
| What lands? | `regenerate/plain-diff.ts` reads the change, `regenerate.ts` drives the coding and unit-test loop, `land-change.ts` commits the verified result and `plain-diff-result.ts` describes it. `conformance/conformance.ts` owns the separate black-box test loop. `conformance-memento.ts` identifies the affected mementos, `test-labels.ts` identifies missing or stale labels and `suite-review.ts` keeps the reviewer's history. |

### Shared workflow components

- `system/concurrency.ts` grants FIFO slots to separate pools for jobs and capture workers. Waiting can be cancelled; active work releases its slot after cleanup. The job registry owns lane order and retry policy. `system/atomic-write.ts` publishes chat records and run reports by replacing a file with a complete sibling.
- `project/config-mapping.ts` reads YAML mappings with their original text. Diagnostic callers retain parse errors; ordinary settings readers ignore unusable mappings.
- `agent/structured.ts` gives a submit tool one reminder. One-shot decisions own a fresh executor; `review/reviewer-session.ts` keeps one executor and resets the verdict per round. `review/review-history.ts` tracks incremental diffs, arbitration, upheld findings and dismissals.
- Both tracks use `preparePlainDiff` for the starting memento and `workbench/pulse-agent.ts` for their tools, notes, services and executor. `workbench/testing.ts` runs and records unit checks. The tracks decide when to call the debugger and what blocks landing; `healing/debugger.ts` records the diagnosis and shared lesson.
- `chat/chat-idle.ts` schedules delivery when the chat is idle. Background skill results are batched; checkpoint findings are sent singly and expire when their pulse ends.

## Capturing the core with turri

**Layer 0 is complete.** The six captured libraries - `system`, `plain`, `prompts`, `project`, `context` and `ledger` - and their unit tests are regenerated from the mementos in `plain/`. The chain ends at `ledger.plain`. For changes to any of the six, update the memento and scenarios, regenerate through `ledger.plain` and follow the [verification and adoption workflow](../plain/scripts/README.md).

The goal is to review one piece of code beside its \*\*\*plain, regenerate it and replace that piece alone. The rest of turri must still work with it. A good boundary lets the person explain what the piece promises, which inputs it owns and what can go wrong without following calls through the whole harness.

Start with a small, deterministic capability. For example, `checkNode`, `verdictOf` and `describeChecks` in `system/checks.ts` can be exercised through `system/index.ts`. Keep the host's version lookup outside the verdict rules. A library is a useful starting point, not a requirement to capture all of it in one module. Extract a smaller piece when its contract can stand alone.

1. **Keep a reference.** Pin the core, CLI, test suite, dependencies and fixtures. Run the original first. Use an isolated checkout for the replacement, with the original available to restore.
2. **Review the contract.** Describe inputs, results, errors, side effects, persisted formats and ordering in the \*\*\*plain. Review concrete examples against the original. Specify observable behaviour, not private helpers or algorithms. Name the lower-level contracts the piece consumes.
3. **Run the same checks on both implementations.** Keep the original contract tests outside the regenerated files. Exercise the library through its named interface. A test that imports or mocks a private file can help diagnose a failure, but requiring that private file in a replacement would accidentally specify its layout.
4. **Swap just the implementation.** Verify the candidate is actually loaded and the original is not available as a fallback. Keep callers, fixtures and expectations fixed. Run the component checks, affected callers, `npm run check:full` and the relevant scenarios in `turri-e2e`. Before accepting the swap, compare full E2E results with the reference.
5. **Resolve differences before moving on.** Compare outcomes, events, files, history and recovery, not model prose, exact timings or generated code bytes. A scenario that never reached the behaviour is unverified. Reproduce mismatches with a small deterministic test and correct the memento, implementation or independently demonstrated test defect. Regenerate from the corrected memento rather than patching generated output. An intended behaviour change belongs in a separate change to the reference first.

## Test layout

Put a suite in `tests/<library>/` beside others that exercise the same behaviour. For example, `tests/codebase/records.test.ts` checks what is stored on disk, while `tests/pulses/loop.test.ts` checks what work those records lead to. Run a domain with `npx vitest run tests/pulses/`. The domain names and import order come from `tests/architecture/libraries.ts`.

Suites are independent entry points discovered by Vitest. They can import and mock source files directly. Keep a helper used by one domain there; share helpers across domains through the named exports of `tests/support/index.ts`. Vitest loads `tests/support/setup.ts` separately for isolation and cleanup. Keep snapshots in the suite's `__snapshots__/` folder. Parser fixtures keep their repository-relative paths in `tests/data/`, and the packed-package consumers live in `tests/contracts/`.

## Prompts

What turri's agents are told - each agent's task, the notes the harness sends it as it works, the chat's and the sentinel's system prompts, the instructions compaction follows - is written in `genome/prompts/`, one Markdown file a prompt, by area: `agent/` for what every agent is told, then `regenerate/`, `capture/` and so on. The code decides what an agent is told and works out the values; the files say it. A tool's description and its parameters are still written beside the tool, and so are a tool's results and turri's errors.

The prompt library snapshots all prompt sources and partials when the core loads it, then parses each on first use. A running process keeps that snapshot. Source mode reads `genome/prompts/`; the compiled core reads its own `dist/genome/prompts/` copy from `npm run build`. Restart after editing prompts, rebuilding first for compiled use. Both agent profiles check their correction prompts before opening the agent. Prompt errors are installation or programming errors, so a pulse stops without retrying or attempting to repair the project.

The code formats a prompt with `formatPrompt(name, values)` (`src/prompts/prompts.ts`), its name its path there without `.md`: `formatPrompt("regenerate/fix-method", { unitTests: true, ... })`. A prompt is a template in a small subset of Handlebars, so the file reads as the text the agent gets:

- `{{name}}` - a text value, put in as it is.
- `{{#if name}} ... {{else}} ... {{/if}}` - a passage kept or left out by a flag; `{{else}}` is optional, and they nest.
- `{{> area/other}}` - another prompt, in place, given the same values: a passage several prompts share, like `regenerate/integrity-rules`.
- `{{!-- ... --}}` - a note for whoever reads the file, which no agent sees: what the values are, where the prompt goes.
- `\{{` - two braces, as they are.

As in Handlebars, a block tag or a note alone on its line takes the line with it, and a partial alone on its line stands for the line. The file's last newline is not part of the prompt. Loops stay in the code: a list is formatted there and given as one value.

A prompt and the code that fills it cannot drift apart: formatting one rejects a value it does not use, one it needs and is not given, and anything between two braces it does not know, and `tests/prompts/prompts.test.ts` reads every `formatPrompt` call in `src/` and holds the values it gives to the ones its prompt uses - and fails on a prompt file nothing uses. Give the values as an object written out at the call, so the test can read them.

## Known edges

- Judges default to the executor's model. Real separation wants a different provider - set `model:` on the gate. An unconfigured model falls back to the executor's with a note rather than failing the run.
- The executor keeps one session across steps and retries, so context builds up with attempts. Long skills want compaction or a session per step.
- A gate's escalation lives in memory (LangGraph's `MemorySaver`): it must be answered in the same run.
- The gate machinery has no automated coverage; see [trying the gate semantics](skills-and-gates.md#trying-the-gate-semantics).
- Jobs live in memory: there is no resuming a job after [pi](https://pi.dev) exits. The work itself is on disk, so a killed job leaves a partial build rather than nothing.
