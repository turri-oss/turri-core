# Capture

Capture takes an existing codebase and captures what it does into \*\*\*plain. From then on you work on the \*\*\*plain: the code is regenerated from it, and the original codebase is abandoned.

```bash
cd ~/my-app
turri capture                     # this folder, into ./plain
turri capture ../other-app --harness-model anthropic/claude-opus-4-5 --coding-model anthropic/claude-sonnet-4-5
```

In the chat, `/capture [path]` does the same in the background. Only you start it: the chat can tell you about it, but cannot run it, since a capture turns conformance tests on in the project it writes (`src/capture/`).

The chat takes part around it, and asks nothing:

- **A brief, compiled.** As `/capture` starts, the chat writes `plain/.turri/capture/brief.md` from what is there already - the codebase's README, its `AGENTS.md` or `CLAUDE.md`, the titles of its docs, and what you said in the chat (`src/capture/brief.ts`). The sort, the overview's root and the writers read it: that `scripts/` is tooling, how the tests run, your team's words for its concepts.
- **One tool, `capture`,** which the chat's agent calls about a capture running or finished - how far it is, what it settled as a rule, which features it found in a folder - reading only what the question needs from the graph the capture writes (`src/capture/guide.ts`).
- **A guide after it.** Each writer says which behaviours each functional spec captures, and each behaviour cites its line, so the chat answers both ways: where a behaviour of the code went, and which code a functional spec comes from. It leads your review in the order mistakes cost most: the rules and the glossary, then what was disputed and dropped, then the scenarios no trial tried, then each module in the order it is built.
- **A line per checkpoint,** saying what the steward found and what it did - or that nothing looked off.

The chat that started `/capture` keeps a trace you can scroll back through: each step as it ends, with the time so far, each agent's plan and finding, and its time and cost. For example:

```text
capture · sort done: 1 evidence chunks, 10 files not captured - 3s
capture · card calc_cli: Unknown commands print help and exit 0; invalid integers are all listed in one error with exit 1.
capture · cards done: 2 chunks, 7 behaviours, 10 symbols, 0 states - 21s
capture · features done: 4 features - 80s
capture · writer add: `add` accepts `[+-]?[0-9]+` only, and reports every invalid operand in one error.
capture · Captured 6 functional specs in 2 modules, with 34 scenarios and its testing scripts.
```

Each agent opens with a **plan**: one sentence about what it will inspect, write or test. Each reports a concrete finding in its submission: what it discovered, corrected or could not verify. Neither needs a separate model call, and neither enters the chat model's context. While capture runs, the widget above the input shows finer detail (`src/capture/progress.ts`):

```
capture calc  ✓ sort ━ ✓ cards ━ ✓ overview ━ ✓ features ━ ⠋ writers ─ ○ per module ─ ○ files  phase 5 of 7
  ██████████▓▓▓▓▓▓▓▓▓▓▓▓▓▓  1 of 3 features written, 2 at work · 1m 50s · $0.54
    writer add          30s  ○ read calc_cli/cli.py · thinking
    writer multiply     12s  ○ grep _run_arithmetic · waiting for the model
  writer help: an unknown command prints the help text and exits 0
```

- **The phases**, the graph capture's steps grouped: those done ticked, the current one spinning and those to come.
- **Under them, the phase's work,** where it is counted: the cards written, the features written, the modules checked. Then that work in words, how long the capture has taken, and what its models have cost.
- **A line for each agent at work:** what it does, for how long, the last file it read or searched, and what it is doing now.
- **The last line:** what the capture said last.

`turri capture` prints a line as each step ends.

When it ends, turri asks whether to open the captured project. A chat works on the project of the folder it was opened in, and `plain/` is a project of its own. On yes, the chat closes and `turri` starts again in `plain/` with that project's configured model and thinking. There, `ctrl+h` shows its \*\*\*plain, `/regenerate` builds it, and the chat tells you its report. On no, the chat tells you the report where you are, and `cd plain && turri` opens it later. A host - a desktop app - opens projects itself, so it is not asked.

## What it aims for

**The interface, whole and exact.** What a user, a client or a script calls is the contract the regenerated software must keep, call for call: every command and subcommand; every option with each name it has, its value, choices and default; every route with its method, path, parameters, fields and status codes; every environment variable and configuration key; every message, output format and exit code a script sees. It is never guessed, never left out as obvious or as the stack's - a stack says how errors are shaped, never which options exist - and never cut for readability. So it is not left to prose at all. It is taken from the code as data - each entry checked against the code it cites - into each part's **interface reference**, a linked resource beside the \*\*\*plain (`resources/interface/<part>.md`) that every functional spec about it carries, through the part's interface concept (`:HttpieInterface:`), to every agent that regenerates or tests the code: the details exact there, the prose free to name them and say what each does. Then capture holds the \*\*\*plain to it: the rules every feature follows are checked at the lines of code that decide them before any feature is written; each writer works from its feature's entries; what no functional spec names goes to a gap writer; and each module's \*\*\*plain is checked against the reference and the code at the end (steps 4, 5, 11, 12 and 13 below).

**Scenarios that hold on the original.** The scenarios are what the regenerated code's conformance tests check, so one the original itself fails is wrong twice: a coding agent builds to it, or its module's tests fail for good. They are written by agents that read the original and never run it, so before the \*\*\*plain is written each is run against a copy of the original, as its conformance test will run it, and corrected to what the original does (step 13). And each module is a concern of its own, never one that holds everything, put in the order its behaviour is built in, so its scenarios need only the modules before it (step 9).

**Readable \*\*\*plain, not a transcript of the code** - about everything else. An agent that reads code tends to write every detail down, and \*\*\*plain nobody can read is \*\*\*plain nobody reviews. Every capture agent is told (`genome/prompts/capture/capture.md`):

- **What someone sees, not what the code does.** A line stays when a user or client would notice the difference and care. Function names, file layout, helpers and internal data shapes are left out.
- **Only where the code departs from the default.** The default is the stack's conventions, the domain's conventions, and the functional specs before this one. An odd rule is written exactly; cookie-cutter behaviour takes a line or none.
- **Exact where exactness is the contract.** Endpoints, fields, status codes, flags and formats are captured exactly.
- **Edge cases go in scenarios.** A functional spec states the rule - `the url is an absolute http or https URL` - and its scenarios pin the edges with concrete values. An example, or what one wrong input answers (`nope` answers 422 `validation_error`), is a scenario's, never said again in the functional spec. How a wrong input is answered is the stack's, unless the original answers otherwise.

**About 80% right.** Capture tries its scenarios on the original, but does not regenerate and compare. You close the gap afterwards: regenerate, run the original's tests (or the conformance tests written from the scenarios) against the result, and capture what is missing as ordinary \*\*\*plain changes.

**Offline.** No capture agent can ask anything. Whatever the code leaves open, each agent decides itself, and says so. The [report](#the-report) collects every such decision.

## One pipeline, linear in the codebase

Capture is one pipeline whatever the size: a graph of the code, built by many small agents, from which features, modules and the \*\*\*plain are made. No agent sees the whole codebase: each reads a chunk of about 1,500 lines, a group of about eight cards, or one feature, and looks up the rest itself - read and grep over the whole codebase, and the graph's tools. What needs the whole codebase is done by code, or by a tree of agents. Every task runs as soon as its inputs exist, never a phase at a time, so the time follows the longest chain of dependent tasks. A small codebase collapses it rather than taking another path: one chunk gives one card and no edge pass, the overview's tree is its root alone, one feature is one module with no agent, and the steward starts only when a signal fires.

Agents decide, code checks. What needs judgement - what a file is, what code does, what it connects to, what a user sees - is an agent's. Code never guesses: it checks every answer against the code, each quote at the line it cites, and asks the questions that are set arithmetic. An agent that cannot settle something says so, and the report says it.

## How it works

The design, with the reasons for each step, is in turri's design notes; what each step does (`src/capture/graph/`):

1. **Sort, carry and chunk** (`sort.ts`). The map (`src/capture/map.ts`) lists every file - through git in a repo, without dependencies, caches or the capture's own folder - and a regex labels each. One agent, shown the folders and file names alone, corrects the labels by folder or glob into each file's fate: **capture** (the software's source), **carry** (copied byte for byte into the base folder: content the software loads, assets, vendored code), **evidence** (the original's tests and docs, read, never copied) or **leave out** (tooling, generated files, CI). The harness checks every glob matches something. The carried files are copied at once. Source, tests and docs are packed in path order into chunks of about 1,000 lines (`TURRI_CAPTURE_CHUNK_LINES`), a larger file in line ranges of its own; a test's fixtures - the files of a `data/` or `fixtures/` folder - are evidence but not chunked: an agent opens one when a test names it.
2. **Cards** (`cards.ts`). One agent per source chunk, all at once, given the chunk with its lines numbered, writes its card with `submit_capture_card`: its behaviours (each a sentence with the line that does it, seen by a user or not), the symbols it defines, the state chunks share without calling each other (config keys, environment variables, files, events, names registered or invoked), the concepts it works with and the words the code uses for them, its interface leads, the patterns it shares with the rest of the code, and what its behaviours reach in other chunks. Each behaviour links to what it acts on in the chunk - `uses`, `reads` or `writes`, `emits` or `listens`, `registers` or `invokes`, `loads`. The harness greps every quote at its line, and sends back a card that leaves out a public top-level definition of its chunk. Where the codebase is a library, what its clients import is found here, where the code is read: the extractor lists the public interface from the syntax before any card is written (`library.ts`), each card's agent is told the public names its chunk defines, and its card is sent back until each is an `export` of its interface - by the import path its clients use, with its signature and the behaviours calling it makes happen, what it returns and raises among them. Each export becomes an entry of the graph carrying its signature, and seeds a feature like any other entry.
3. **Edges.** Once every card is there - the flow's one barrier - each card's agent goes on in its session and turns each need into an edge to another card, with `find_cards`, `read_card`, `link` and `unresolved`. Each link is checked at both ends; a symbol no card listed is added when its definition is quoted at its line. One chunk has no other card, and no edge pass. Code puts each behaviour in the symbol that holds it.
4. **The overview** (`overview.ts`). A tree: groups of about 8 cards, neighbours in path order, each to an agent; their answers 8 at a time to the next level; a root that settles the parts, each part's stack (a `stdlib/` template where the original agrees with it, implementation reqs otherwise), the test reqs, the **rules** every feature follows - each citing the lines that decide it, grepped - and the **glossary**, the concepts every feature names, the cards' synonyms merged and homonyms split. With 8 cards or fewer, the root reads the cards.
5. **The interface** (`interface-step.ts`). Agents per batch of files, from the files where the map found it as soon as the files are sorted, take every command, argument, option, route and environment variable as data - each name, what it takes, its choices, its default and its help word for word - every literal checked by code at the line it cites (`referenceProblems`). The cards' interface leads no entry names go to an agent of their own once the cards are there, and the names the original's tests use that no entry has go to one as soon as the tests are linked, beside the steward and the features, for coverage to hold the \*\*\*plain to. A verifier agent per batch checks what literals cannot show. The entries become each part's interface reference, `resources/interface/<part>.md`, linked through the part's interface concept. An agent that regenerates the code is shown a linked resource up to 8,000 characters and the rest cut, so a longer reference is written in parts each shown whole - `<part>.md`, `<part>-2.md`, ... - its sections kept together where they fit, and the concept links every part. A library's modules the extractor lists also become an implementation req of the part's, by code - each kept at the path its clients import it from - since the reference names them only as names. A library's exports the cards name are entries too, and a library's public interface is listed in the reference by an extractor where its language has one - Python's imports and signatures from its syntax, each module said to be one (`module plain_parser.project`) since a name alone may be a constant, a TypeScript or JavaScript package's entry points and the names each exports.
6. **Checkpoint A** - the steward (below) - after the graph and the overview's root.
7. **Features** (`features.ts`), by code. From each interface entry, **reach** follows the way effects travel - `exposes` forward, `uses` into the behaviours of the symbol used, through state from its writers to its readers, from who emits to who listens, from who invokes a name to who registered it - never from a reader back to its writers. A command and its options are one feature; an option several commands take, with its config key, is one of its own. A library's export with nothing of its own to do - an exception class, a constant, or one the cards link to no behaviour, a record type - is no feature: it is attached (`attaches`) to the features whose behaviours use it - raise it, build it, return it - and their writers say when it is raised and its message, or the fields a caller reads. A name and its re-export - `plain_parser.plain_file_parser` for `plain_parser.plain_file.plain_file_parser` - are one entry, named where it is defined, the other import path its alias: one feature, one writer. A library's export never joins another package's as its facet - `calc_lib.sum` stays the library's, however much of it `calc_cli`'s `main` reaches - so the library and its client are features apart. A feature that owns no behaviour has nothing of its own to write: its entries join the feature that owns what they reach - one of their own package first, so a CLI's `main` never joins the library it calls - or, reaching nothing, the one that owns the code nearest where they are defined - a command whose branch another entry's feature holds is written there, once. A behaviour one feature reaches is that feature's; one several reach goes to the narrowest - the whole program keeps only what nothing narrower reaches - and one equally narrow features reach is a feature of its own, which a small agent keeps, merges into one of them or drops. A rule's instances are the rule's; a behaviour no entry reaches is plumbing, or - when a user sees it - the steward's to settle. Code works out which features build on which.
7b. **Shape** (`shape.ts`). One agent over the whole graph, on the harness model, once code has formed the features and before anything is decided from them. Code forms a feature from each entry along the edges; it cannot tell one capability seen from two sides - a command and the function behind it - from two, a helper from a capability, two cards' words for one behaviour from two. The shaper can, and molds the graph as it judges, with full freedom: features merged, split, created, dropped and renamed; behaviours moved, merged into one - what pointed at the others, tests and docs, pointing at it - and dropped as incidental; entries moved to the capability they are; concepts of the glossary that are one idea merged, every use of them the kept one's. It is shown each feature with its entries, files, what it builds on and its behaviours (`read_feature` for one whole), the behaviours a user sees that no feature owns, and the glossary, and the code to read. It also names each feature's **capabilities** as it ends up - the entries a caller invokes it by - its other entries their helpers: the writer writes one functional spec for each capability, and the helpers as part of them; the spec limit counts the shaper's capabilities; and coverage counts a helper's name covered once its feature is written. Code applies its operations in order, each through `applyOp`, which refuses one that would leave a behaviour with no owner or two; what was applied and refused is said in the progress, every operation recorded in the graph's ops. An optimiser, never a gate: a shaper that fails leaves the graph as code formed it. The steward's checkpoint B, the modules and the writers then work on the shaped graph.
8. **Checkpoint B** - the steward - after the features, before any writer.
9. **Modules** (`modules.ts`). One feature is one module, with no agent. Past 40 features, a tree: groups of 20 neighbouring features each gathered into concerns, then a root that merges the concerns that are one, seeing a line each. Otherwise an agent gathers the features into concerns - what a person looks for in one file - listing them core first: the domain, its data and rules, before what reaches it from outside - commands, routes, screens, formatting, configuration. Code puts the modules in the order they are built: each after those its features build on, and after those whose code its files import - the import graph, there whatever the cards linked - two features that need each other in one; where neither decides, in the agent's order. It runs before the writers: a module is built and conformance tested before any module after it exists, so each writer is told its feature's module, its place in the chain and what the modules before it build - their commands, their operations of the library - and its scenarios use only that: a library's operation called through its public API, a command run only in the module that builds it or one after. The part's test reqs let its tests do both.
10. **Tests and docs** (`evidence.ts`). An agent per chunk of tests or docs links each test to the behaviours it exercises and each statement of the docs to the behaviours it describes, through the cards. A writer is given its feature's tests and docs. Beside the writers, an agent with a shell on a copy of the original runs its own suite and says which tests pass: a scenario recast from a passing test is held without a trial.
11. **Writers** (`writers.ts`). One per feature, all at once, each given its feature's behaviours with their lines, its interface entries, its tests and docs, the stack and the rules, and the glossary. A feature of more than 8 behaviours has sub-writers instead, a group of its behaviours each - a file's kept together - their records put together as the feature's. A writer reads the original as it likes, and writes back into the graph what the cards missed - `add_behaviour`, `link`, `dispute` - and concepts the glossary lacks with `propose_concept`. It writes one functional spec per capability a caller invokes - a command, a route, a screen, an operation of the library - its refusals, edge cases and errors as bullets and scenarios, never functional specs of their own; a record with more functional specs than its feature has capabilities (or, for a feature with none of its own, than one for every four behaviours) is sent back to fold them. It submits a record, never a file: functional specs and scenarios, which behaviours each spec captures, those it dropped and why, and the scenarios that recast an original's test. Where the part is a library - the extractor listed its public imports - its writers are given them, and each writer the exports its feature is reached through with their signatures, and captures each public function or class as an operation: a concept proposed for it, naming its import path and signature and what it does, and functional specs about it - what it takes, returns and raises - a behaviour reached both by a command and by an operation captured once, about the operation. Two writers never name one operation twice: a concept proposed for an import path another concept names - by either of its paths - is refused, and the writer told which to use. A coding agent builds what the functional specs ask for and reads the reference as context: told of a library's names by the reference alone, it laid out the modules and wrote functions of its own in them. A test that calls a public operation by its import path is a black-box test of a library, recast as a scenario that calls it; the trials call it too. A record sent back is sent again in part: the functional specs changed, the rest named `unchanged`. The first writer to claim a func-id keeps it.
11b. **Editor** (`edit.ts`), a part at a time, once the writers are done and before coverage asks what the \*\*\*plain leaves out. One agent reads the part's \*\*\*plain whole - every module in build order, feature by feature with the capabilities and helpers each was given, every functional spec with its scenarios, the shared definitions and reqs - never the code, and hands it back as it reads best, with full freedom: any functional spec written anew, polished, merged, split, renamed, reordered or moved to another module; scenarios rewritten, moved or merged; a catalogue or a long text made a linked resource (`resources/<name>.md`) and linked; a req a functional spec says dropped; concepts that are one merged; the glossary and the reqs as they read best - every technical detail kept. Code checks only what would keep the files from parsing - a module, a func-id, a kept spec never written, a concept no definition gives, definitions in a circle, a link to no file - and a part that never parses is left as the writers wrote it (`EditedPart`, applied as the part is assembled; a module it leaves with no functional spec leaves the chain). It takes over what the readability pass did.
12. **Coverage** (`coverage.ts`), by code: every behaviour captured, dropped with why, a rule's or plumbing; every interface entry named in the \*\*\*plain, and every public name of a library by its own name - or, as a helper, by its feature being written; every documented behaviour captured; every needed file carried. What no feature holds goes to a gap writer.
13. **Per module** (`per-module.ts`), every module at once, the two one after another: the **interface check** against the reference and the code; and the **trials**, each batch of the scenarios the original's passing tests do not already show run on a copy of the original of its own, as its conformance test will run it - held, corrected to what the original does, removed, or not tried, with why. Each sends its changes against a func-id or a scenario-id, never to a file.
14. **Files** (`files.ts`). Code writes the modules, the test plain files, the interface references and the config, once. Each part's testing scripts reuse a stock runner where one fits - the overview's root chooses it, and names the variables the original's tests read, an interpreter's own name (`python`) read as none - and turri's testing-script skills otherwise. The parser checks every module, and the report is written.

### The steward

What looks off is handled without asking anyone. **Code measures a signal**; a **steward** - an agent on the harness model, a fresh conversation for each thing flagged - **chooses a fix** from a short list; **code applies it** and measures the signal again, twice at most. Still off, the capture goes on as it is, and the report says so first. It never stops and never asks.

| Looks off | Measured by code | What the steward can do |
| --- | --- | --- |
| Needs no agent could connect | 3 or more unresolved edges | resolver agents, one a need |
| A carried folder nothing loads | no `loads` edge into it | re-sort it as evidence or left out, or keep it |
| A card with almost nothing | fewer than one behaviour for 300 lines | redo the card on the writing tier |
| One concept on unrelated code | its chunks in parts of the graph no edge joins | split it in the glossary |
| A rule many cards contradict | two or more cards whose patterns say otherwise, as the overview's root counted them, or a rule a writer disputed | narrow it, or drop it |
| A feature too large | more than 40 behaviours | split it |
| Two features that are one | half their code shared | merge them |
| Behaviours a user sees that no entry reaches | user-visible plumbing | a feature of their own, or plumbing with why |
| A module too large | more than 150 behaviours | split its concern |

Checkpoint A comes after the graph and the overview, B after the features; a module too large is caught as soon as the modules are known.

### Debugging a capture

- **Each task's result is a file of its own,** `.turri/capture/tasks/<step>/<task>.<hash>.json`, under the hash of its inputs - its prompt and its model among them - with what it cost, how long it took, the checks that sent it back and its transcript's file. Run again, a capture reuses every result whose inputs did not change: a changed prompt reruns only the tasks that use it.
- **Every task is a fact in the ledger** (`capture.task`), with each step's end (`capture.step`), each expectation (`capture.expect`), each fix of the steward (`capture.steward`), and what must always hold - every behaviour one owner, every feature in one module, `requires` with no cycle, a written feature's behaviours each captured or dropped - checked at each step's end once the features stand (`capture.invariants`).
- **The graph** is written after each step as `.turri/capture/graph/nodes.jsonl`, `edges.jsonl` and `ops.jsonl` - every node and edge with the task that made it, every merge, split, move, drop and create with who made it and why - for a person and for `jq`.
- **`turri capture --until <step>`** stops after a step - `sort`, `cards`, `edges`, `overview`, `interface`, `checkpoint-a`, `features`, `shape`, `checkpoint-b`, `modules`, `tests`, `writers`, `editor`, `coverage`, `per-module`; a run after it goes on from there.
- **`.turri/capture/expect.yaml`** lists behaviours, edges, rules and features that must come out, each checked after the step that could break it and reported as held or not:

  ```yaml
  behaviours: ["adds two integers"]
  edges: [{ from: "add", to: "total", kind: uses }]
  rules: ["exit code"]
  features: [{ name: "add", owns: ["prints the sum"] }]
  ```
- **`turri capture --again <task>`** runs one task again - by a part of its name, `card src/cli.py`, `writer add` - every other result read back; with `--until` at its step, it runs alone.
- **In debug mode** (`debug:`, `TURRI_DEBUG`, `--debug`) every agent's session is saved in `.turri/sessions/`, its file named in its task's result.

## What it writes

When a captured program itself uses Liquid templates, literal tags and expressions in its examples are emitted as literal text. Markdown backticks alone do not prevent Liquid from evaluating them before the module is parsed. This applies to shared requirements, functional specs and their scenarios.

```
my-app/
  ...                          the original - read only, never written
  plain/
    config.turri.yaml          the config in use where the capture was started, conformance-tests: true, base-folder: assets
    config.turri.<m>.yaml      one per part, when there are several - where its testing scripts go
    template/<part>-shared.plain   what a part's modules share: the stack, test reqs, concepts used across modules
    <module>.plain ...         the modules, a concern each, in the order they are built, each requiring the one before it
    tests/<module>/<func-id>.plain   the scenarios of each functional spec that has them
    test_scripts/              the unit and conformance testing scripts, written by turri's skills
    resources/interface/<part>.md   each part's interface reference, linked by its interface concept (<part>-2.md ... when it is long)
    assets/                    the original's images, fonts and media, copied - the base folder
    .gitignore                 keeps the regenerated code's histories out of the repo
    .turri/capture/            tasks/ - each task's result - graph/, state.json and report.md
```

- **Modules.** Chunks decide what each agent reads; a module is a concern, what a person reads in one file, in the order the modules are built (step 9). Where the concerns' answer never holds, the part is one module.
- **Feature groups.** Each module's functional specs are grouped by feature, one feature's after another's, with no comment line between them.
- **Concepts.** A concept stays in the module that defines it when only that module uses it. A concept used across modules goes to the part's import module, along with every concept its definition uses.
- **The codebase is never written to.** Capture's agents only read it - read, grep, find, ls, and no shell - but for those that try the scenarios, which run the original in a copy of it, removed once they are done.
- **The base folder.** The carried files - assets, and content the software loads - are copied rather than linked, so the original can be deleted without breaking anything. `base-folder: assets` puts them in the first module's code before its first pulse, at the paths they had.
- **The config.** Capture inherits `config.turri.yaml` from the project in which the chat or `turri capture` was started. That keeps the person's models, thinking, reviews and limits. With no config to inherit, capture writes the full `turri init-config` template. A named harness model selects its vendor's pair: for example, a global Bedrock Claude harness gets Haiku low for coding. `--coding-model` overrides that choice. A custom provider with no preset keeps its named model. The capture agents use their [own three tiers](#models).
- **Capture-specific settings.** Capture turns on `conformance-tests` and wires up the captured project's own unit and conformance runners. The original project's script paths, `module`, `base-folder` and `test-dir` do not carry over. `/capture` uses the project's models, independently of the model the chat is on. A coding model given at chat startup, or `--harness-model` and `--coding-model` on `turri capture`, override the corresponding project model. A config that does not parse stops capture before anything is written ([details](config.md#a-config-that-does-not-parse)).

## The report

`plain/.turri/capture/report.md` replaces the questions a capture never asks. It lists:

- what was written
- what the steward changed, first: a checker can be wrong too
- the rules every feature follows, with the files that decide each: wrong there, wrong everywhere
- the graph: what it holds, each feature with the behaviours it owns, and what coverage found
- what the check of each module's interface against the code corrected, and why
- the scenarios tried on the original: each one corrected to what the original does, removed or not tried, with why; the functional specs corrected with them; what was added to the test reqs. The summary says how many held as written.
- each part's modules by concern, in the order they are built, what each needs of those before it, and the scenarios rewritten to need only those before their own
- the testing scripts: where each is, or why it was not written and which skill to ask for
- the parser's check
- what could not be captured
- each part's interface reference: where it is, what it holds, what was left out of it and why, and what could not be taken
- the interface its \*\*\*plain still names nowhere - options, commands, routes, screens, environment variables - each with why its writer dropped it, or with none when no writer settled it. Those with no why are counted in the summary: a user could call them in the original and will not find them in what is regenerated.
- what was left out and why
- every assumption
- what the agents were unsure of
- what they dropped as incidental
- what to do next

Its first lines are the summary the command line and the chat show. In the chat, the report comes back once the capture ends, and the chat's agent passes it on.

## Stopped, finished, run again

- **Stopped part-way.** Every task's result is a file of its own as it comes. Run `/capture` or `turri capture` again with the same output folder: every task whose inputs did not change is read back, and the rest run. Run `turri init-config` in the project first to change models after a provider failure: a task on another model is a task with other inputs, and runs again.
- **Finished.** A finished capture is never run over. To capture again, move `plain/` out of the way.
- **A folder that is not a capture.** Capture refuses a `plain/` that holds anything but its own state - or a capture an earlier turri started on another pipeline - and `--into <folder>` names another folder.

## Models

Each step's agents run on one of capture's three tiers, at the step's effort - what catches the agent when it is wrong decides how strong it must be: a grep, and Haiku is enough; nothing, or every writer inherits it, and it is Sonnet.

| Role | Steps, and their effort | Default |
| --- | --- | --- |
| `capture-exploration` | the interface taken from the code (low) | **Haiku** |
| `capture-analysis` | the sort and the interface's verifier (low); cards and edges, the overview's groups, the modules, tests and docs, resolvers, the interface check and the trials (medium); the unclear groups (low) | **Sonnet** |
| `capture` | the overview's root, the writers and the editor (high); custom testing scripts | **Sonnet, high** |

The steward runs on the harness model, as the sentinel does.

`init-config` sets all three entries each time it runs. The table shows the Claude defaults; other model families use the selected coding model for exploration and analysis and the harness model for writing. For example, with Anthropic:

```yaml
models:
  capture-exploration: anthropic/claude-haiku-5-5:low
  capture-analysis: anthropic/claude-sonnet-5-5:low
  capture: anthropic/claude-sonnet-5-5:high
```

A tier's model is the role's; the effort is the step's. Headless capture resolves the same defaults without needing `init-config`; a Bedrock Claude harness uses its inference geography. Capture prints the resolved models at startup, and each agent's elapsed time and cost at completion. Capture turns have at least ten minutes - a role, `models.default` or `turn-limit` may give them longer, never less, since `turn-limit` is set for coding turns - and scenario trials at least thirty, unless the limit is off.

How many agents of one model work at once starts at `--parallel` (8 by default) and grows as they succeed, halving when the provider pushes back. Agents of one step share their system prompt - the step's prompt, the rules, the tools - and the first goes alone until its first answer streams, so the others read the provider's cache of it. What is an agent's own - its chunk, its feature, a trial's copy of the original and the walls that name it - opens its first message instead.

`--harness-model` and `--coding-model` are also written into the new project's config, for the chat and the regeneration that follow.

## After a capture

1. **Read the \*\*\*plain and the report,** in turri opened in `plain/`. From now on the \*\*\*plain is the source of truth.
2. **Regenerate,** first module first: `/regenerate`. Its testing scripts are written already. Any the report says were not, ask turri for first (`implement-unit-testing-script`, `implement-conformance-testing-script`).
3. **Compare with the original** by hand: its own tests, the scenarios' conformance tests, a look at what is launched. Each difference becomes a \*\*\*plain change.
4. **Abandon the original** once you are satisfied.
