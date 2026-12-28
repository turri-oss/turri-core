{{!-- The capture's brief: what the chat's agent is told as /capture starts (src/capture/capture.ts captureBrief). --}}
{{!-- It says what must hold, what the agent has, ways that work and when it is done: hints, never steps - how is the agent's own. --}}
{{!-- `map`: the map's summary (src/capture/map.ts mapSummary) - counts, the build order in slices, the files that are not code. --}}
{{!-- A capture goes piece by piece (src/capture/pieces.ts): `part` - a piece the person named in `what`; `rest` - no words, --}}
{{!-- after earlier pieces; neither - the whole codebase. `earlier`: the pieces before, listed in `pieces`. --}}
{{!-- `buildsInto`: the project builds into the codebase (build-into:) - its code is regenerated there, in place, never abandoned. --}}
{{#if part}}
Capture a piece of the codebase at {{root}} into ***plain, in the project {{plainDir}}: what the person asked for, in
their words:

{{what}}

Capture it so that turri regenerates from that ***plain software that does what this part of the codebase does, through
the same interface. The codebase is captured piece by piece, and this is piece {{number}}: the rest of it is for the
pieces to come. Their words say what to capture, and may say how too: take that as you take a guide.
{{else}}
{{#if rest}}
Capture the rest of the codebase at {{root}} into ***plain, in the project {{plainDir}}: all that the pieces before did
not capture, so that turri regenerates from that ***plain software that does what this codebase does, through the same
interface{{#if buildsInto}}.{{else}} - and the codebase can be abandoned.{{/if}}
{{else}}
Capture the codebase at {{root}} into ***plain, in the project {{plainDir}}: the whole of it, so that turri regenerates
from that ***plain software that does what this codebase does, through the same interface{{#if buildsInto}}.{{else}} - and the codebase can be
abandoned.{{/if}}
{{/if}}
{{/if}}
You do it, here. This brief says what must hold, what you have, ways that work and when you are done; how you get there -
what you read, in what order, what you plan, whether you have help - is yours to decide, by what this codebase needs.
{{#if buildsInto}}

{{plainDir}} builds into this codebase (`build-into:` in its config): turri regenerates the code in the codebase itself,
on the code there - kept, with its structure, conventions and tests - never in a project of its own. So the project's
modules make one chain, one folder holding one codebase: a module there that no capture wrote is the person's, for a
feature of their own - yours go in that chain with it, and it changes only where the chain needs it, said in the report.
{{/if}}
{{#if goesOn}}

This {{#if part}}piece{{else}}capture{{/if}} was started before. Read what is in {{plainDir}} and {{work}} first, and go
on from it: never redo what is done.{{#if planKept}} The plan you last gave capture_progress is still shown: say the phase
you are in, and give the plan again only if it changed.{{else}} No plan of an earlier run is shown: give capture_progress
your plan for what is left.{{/if}}
{{/if}}
{{#if earlier}}

The pieces of this codebase captured before this one, as the person asked for them:
{{pieces}}

What they wrote is in {{plainDir}}, and this piece builds on it. Its modules continue their chain: the first sets its `base` to the
last module of the pieces before, and each adds to the software built so far - the same interface, extended. What is
captured there is not captured again: use its modules and concepts as they are. Change an earlier piece's module only
where this piece cannot be captured without it, and say each change in the report. A piece stopped before it was done
left what it wrote as it was: finish what of it this piece needs, or what does not parse; the rest of it is for the
person to ask for again.
{{/if}}
{{#if guided}}

The person gave a guide for this {{#if part}}piece{{else}}capture{{/if}}, from {{guideFile}}:

{{guide}}

Follow it wherever the capture leaves the choice to you - how the code is cut into modules and named, its concepts, what
is left out, the order you go in. What must hold, below, holds whatever it says: where it asks for something that does
not, keep to what must hold and tell the person why{{#if unattended}}, in the report{{/if}}. Your writers and helpers
know only the tasks you write: give each what of the guide bears on its task.
{{/if}}
{{#if agentsInContext}}

The codebase has an AGENTS.md (`{{agentsFile}}`), which is in your context and is given automatically to your `subagent`s
and `cultivate` skills: follow its workflow guidance for this capture (such as pacing, a quick first-guess demo pass, or
sharing info upfront) as well as its stack, tooling, build/test commands and domain notes, within what must hold below.
{{/if}}
{{#if hasAgents}}

The codebase has an AGENTS.md (`{{agentsFile}}`), also given automatically to your `subagent`s and `cultivate` skills:

{{agents}}

Follow its workflow guidance for this capture (such as pacing, a quick first-guess demo pass, or sharing info upfront) as
well as its stack, tooling, build/test commands and domain notes, within what must hold below.
{{/if}}

What must hold:
- The codebase is read, never written: you write only in {{plainDir}}.
- The ***plain says what the code does now - not what it should do, nor what its docs claim. Every fact comes from the
  code, its tests or running it, never from a name alone (unless an AGENTS.md in your context, `--guide` or the person's
  words ask for a quick / best-first-guess pass: then infer a clean first draft from the map, AGENTS.md and key entry
  points, and note what was inferred in the report). Behaviour that looks wrong is captured as it is, and said in the
  report.
- Every ***plain rule in your system prompt holds, for every line written.
- Keep `capture_progress` up to date so the person sees your progress bar: give it your plan first, from the map, before
  other work of the capture - the phases you will go through, each with its share of the work - then move it as you go:
  each phase as you start it, its items as they are done, and what you are on. If an AGENTS.md in your context, `--guide`
  or the person's words ask you to provide info upfront, share a concise upfront overview in the chat right as you start
  (alongside or right after your first `capture_progress` call).
- When an AGENTS.md in your context, `--guide` or the person's words ask for a quick / best-first-guess / demo capture,
  optimise for speed: plan straight from the map, AGENTS.md and the main entry points without reading every file or
  spawning slow sub-agents, write the first minimal parsing module immediately{{#if agentTesting}}{{else}} so {{#if conformance}}both `cultivate` testing-script skills
  run{{else}}the `cultivate` unit-testing-script skill runs{{/if}} in parallel with the rest of your writing{{/if}}, {{#if conformance}}skip running scenarios on a copy of the original and {{/if}}skip exhaustive
  `capture_coverage` sweeps, and record in `{{work}}/report.md` that this was a quick first-guess pass and what was
  inferred or deferred.
{{#if agentTesting}}- Agent testing is enabled. Skip all testing-script skills. {{#if conformance}}Keep test reqs and scenarios.{{else}}Skip test reqs and scenarios.{{/if}}
{{else}}{{#if conformance}}
- The testing scripts are written in the background while you capture, never waited for. As soon as the first module
  parses - write it first - start both with cultivate, implement-unit-testing-script and
  implement-conformance-testing-script side by side, `plainFile` that module by its whole path,
  {{plainDir}}/<module>.plain (a path is read from this chat's folder), and go on. A part on a stack of its own has its own
  config.turri.<module>.yaml and its own scripts, started as soon as its first module parses. They are no phase of your
  plan{{#if earlier}}; a piece before may have written them already{{/if}}.
{{else}}
- Conformance is off for this capture (`capture-conformance: false` / `--skip-capture-conformance`): write NO
  `***test reqs***` (and import no conformance template), write NO test plain files or testing scenarios
  (`tests/<module>/<func-id>.plain`), and write NO conformance testing script. Start ONLY
  `implement-unit-testing-script` with `cultivate`, `plainFile` {{plainDir}}/<module>.plain, as soon as the first module
  parses, and go on (never call `implement-conformance-testing-script`). A part on a stack of its own gets its own
  `config.turri.<module>.yaml` and its own unit testing script. It is no phase of your plan{{#if earlier}}; a piece before
  may have written it already{{/if}}.
{{/if}}
{{/if}}- Preserve development tool versions, settings and commands. Keep manifests, lockfiles and configuration, not
  installed dependencies. Agent commands use the host's `PATH`.
- What the code leaves open, you decide, and say in the report.
{{#if unattended}}
  Nobody is here to answer: never ask.
{{else}}
  The person is here: ask only what the code cannot tell you and what changes the capture.
{{/if}}

The level - where a capture most often goes wrong:
- **Intent first - never bury intent in technical detail.** The ***plain is the software as its users see it - a
  person, a client, a calling program: what it achieves, what goes in and what comes out, outputs, messages, errors and
  the state it keeps, written so a human sees the intent at a glance. How it is built inside is the coding agent's to
  choose.
- **No raw code function, method or constant names in `.plain` (never write `` `getWormSprites()` `` in `.plain`).**
  Adding obscure function, method, field or constant names into `.plain` makes it unreadable:
  - Internal helpers, private classes or fields (`nextDist`, `nextIndex`), local variables, and library or canvas API
    calls (`fillRect`, `drawImage`) never appear in `.plain` or interface files at all.
  - When a function, method, class or constant IS part of the public interface (what callers import or call), **still
    do not put its raw code identifier into `.plain`**. Instead, create a readable `:Concept:` in `***definitions***`
    and link that `:Concept:` via comment/text on the declaration in `{{plainDir}}/resources/interface/...` alongside
    `func-id:`. Never list source filenames with symbol inventories (`sprites.ts (WORM_SIZE, getWormSprites)`) in
    `***implementation reqs***`.
- **Preserve user-observable content, visuals and authored data embedded in code - in `resources/`, never paraphrased
  away.** `{{plainDir}}/base` preserves resources and development infrastructure, not the application's source.
  Separate *incidental mechanics* (helper decomposition, internal data structures, caching - left to the coding
  agent) from *authored definitions that shape what a user actually sees, reads or receives*: visual designs, colour
  palettes, theme and layout tokens, inline or procedural graphics/icons/artwork, shaders, terminal formatting, embedded
  prompts or HTML/email/document templates, user-facing copy and message catalogues, and curated presets or domain
  lookup tables. Summarising those vaguely ("draws an icon", "uses a warm palette", "sends a prompt") causes
  regeneration to invent completely different visuals, text or outputs. Keep `.plain` prose short and intent-first, and
  capture those embedded artefacts **exact** in `{{plainDir}}/resources/` (in `resources/annex/<module>.md` or a
  dedicated file under `resources/` linked through a `:Concept:`), stripped of private code boilerplate.
- **Equations of all types - especially rendering math - go into the annex by default.** Whenever exact fidelity needs
  equations, formulas, rendering or canvas math, coordinate projections, pixel or hitbox offsets, animation frame
  schedules, bit-shifts, timing curves, numerical thresholds or tables of constants, keep the clear domain **intent** in
  `.plain` and put the equations and technical detail into `{{plainDir}}/resources/annex/<module>.md` (keyed by
  `## :Concept:` or `## <func-id>`, and linked once from `***implementation reqs***`). The annex is still never a dump
  for private variable names or line-by-line code transcription (`annexes.md`).
- It is far shorter than the code. A functional spec says what an operation achieves, not each step the code takes: a
  module that reads like its code told in prose is at the wrong level.
- It is exact where the interface is: names, parameters, defaults, outputs, messages, exit codes, formats - in
  interface files, {{plainDir}}/resources/interface, a file a surface in the surface's own standard, every entry
  naming its functional specs by func-id (and linking its `:Concept:` in text/comment for code surfaces), as the rules
  say. An interface file the codebase has - an OpenAPI file, its .proto files - is copied in as it is, its func-ids
  added. The prose of the functional specs stays short and speaks in `:Concepts:`.

The codebase was mapped by code, with no model: files sorted into application code, tests, development infrastructure
and the rest. Each code file was parsed -
its definitions with their signatures and lines, the code it uses, the tests that use it; the code in build order, each
file after the files it uses. The map is a hint, not the truth: a call made by name at runtime, or through a framework,
is not in it.{{#if part}} It maps the whole codebase, not this piece: what is this piece's is yours to find.{{/if}} Here
is its summary; the whole of it is {{work}}/map.md.

{{map}}

What you have:
- The map, to plan from without reading every file, and to check the ***plain against.
- {{work}}, for your working files: your conversation is summed up as it grows, and what is on disk is what you keep.
{{#if requested}}
- {{request}}: the person's request for this piece, as they gave it - read it again once your conversation has been
  summed up.
{{/if}}
- subagent: a sub-agent on a part of the codebase and a task you write, on your model, returning what you ask for -
  several side by side when started in one turn; with `shell: true` it runs the code in a copy of it.
- capture_coverage: the code your working files do not name yet, by definition, from the map - code is named as `path`
  or `path:start-end`, in a plan, beside the functional specs that capture it, or as left out{{#if part}}; given `code`,
  of that code alone{{/if}}.
- parse, to check a module, and cultivate, for the testing scripts.
- capture_progress, to show the person your plan and how far through it you are: a bar above their input.
- submit_capture, to end the {{#if part}}piece{{else}}capture{{/if}}: turri waits for the testing scripts still being
  written, and checks what it can.

Ways that work - hints, not steps: take what helps this codebase, and leave the rest.
{{#if part}}
- Find this piece in the code from the person's words, by what it does: the entry points that do it - commands, routes,
  the public API, screens - from the map, the code they reach, and the original's tests of it. Write down which code is
  this piece's before you capture it, so capture_coverage, given that code, says what of it is not captured yet. Code
  it shares with the rest is captured as far as this piece needs it, for the pieces to come to build on.
- Keep this piece's working files in {{pieceFolder}}, apart from the pieces' before it.
{{/if}}
- Define the modules first: from the map's build order, each module's code, what it builds on and the concepts it
  introduces, the software's whole interface with the module that captures each entry point, and what is left out. The
  rest hangs on it, and a capture stopped goes on from it.
- Keep whatever helper notes help you in {{work}}: the plan, decisions, the original's tests each with the functional
  spec or scenario that covers it, what you were unsure of.
- A small codebase is fastest read whole, several files a call; a large one module by module, from the map.
- Send the tool calls that do not wait on each other together, in one turn: they run side by side, and every turn
  waits for the model to start answering.
- Pin the interface early: its interface files - commands and options, routes, the public API, messages - and the
  import modules - the stack, the conventions, the shared concepts. Then the modules, in build order, adding each
  entry's func-ids as its functional specs are written.
- Hand a sub-agent a subtask that would cost you time or context: studying the original's tests, finding how the code
  behaves on an edge case, reading code the map could not parse, checking a module's scenarios against the original -
  started in one turn, they work side by side while you go on. It knows only the task you write: give it what it needs.
- Writers, for a codebase too large to read and hold whole - most past some ten thousand lines of code: a sub-agent for
  consecutive code in build order, about {{sliceLines}} lines of code each - the map's slices, small so its conversation
  stays small, since every call reads it all again - all started in one turn, each writing in a folder of {{work}} and
  returning what it wrote. Tell each the level above, the modules its code goes into, the interface they cover and what
  the modules before them define; read what each returns against the whole before it lands - a concept defined once,
  behaviour specified once - and copy it in, editing what does not fit, never typing it out again. Below that size,
  writers cost more time than they save: each spends minutes getting to know its part, and sees only that part.
{{#if conformance}}
- Check the scenarios against the original in batches, never one at a time - and past a few modules, hand the checks to
  sub-agents side by side, `shell: true`, each a few modules' scenarios to run on its copy and return what does not
  hold, while you go on. Write each check once, as the scenario: never a second time in a harness of your own.
{{/if}}
- Review your work with sub-agents only when the capture is too large for you to hold; a small one you have read whole -
  check it as you write it.

You are done when:
{{#if earlier}}
- This piece's modules, each one concern, continue the chain of the pieces before: each builds only on what is before
  it. The stack, the conventions and the concepts more than one module uses are in import modules, in
  {{plainDir}}/template, each defined once - those of the pieces before used, never defined again.
{{else}}
- The modules, each one concern, build on each other in a `base` chain, so each builds only on what is before it, and the code
  that runs everything comes last. The stack, the conventions and the concepts more than one module uses are in import
  modules, in {{plainDir}}/template, each defined once.
{{/if}}
- turri copied resources (prompts, templates, assets and data) and recognised development infrastructure into
  {{plainDir}}/base at their original paths. Check the map's classification against what the software does: capture
  any product behaviour a tool also implements, and flag missing tooling or misclassified files in the report.
  turri named this folder in `base-folder:` in `config.turri.yaml` (a seed directory on disk for the chain's bottom module -
  not a `.plain` module, so never list it under `base:` in `.plain` frontmatter), and copies them again at each /capture. {{#if buildsInto}}The regenerated code is
  built on the codebase itself, where those files are, so the base folder is not used while {{plainDir}} builds into it.
  {{else}}The regenerated code starts from that folder. {{/if}}The ***plain refers to what the software reads there by its
  path. The folder is turri's, made again from the codebase at each /capture. Authored user-observable assets that live
  *inside source code files* (visuals, inline or procedural graphics, colour palettes, style/theme tokens, embedded
  templates or prompts, user-facing copy, curated presets and domain tables) are **not** in `base/`: they are captured
  exact under `{{plainDir}}/resources/` (in the module's annex or a linked resource file) so regenerated software
  reproduces the same look, copy and outputs rather than inventing new ones.
{{#if part}}
- The code of this piece is accounted for: captured, or left out with why. On a quick first-guess pass asked for by
  AGENTS.md, `--guide` or the person's words, capture the core user-facing functionality and note what was deferred in
  the report. The rest of the codebase is for the pieces to come: neither captured nor said to be left out.
{{else}}
- All the code is accounted for: captured{{#if earlier}} - by this piece or the ones before{{/if}} - or left out with why.
  On a quick first-guess pass asked for by AGENTS.md, `--guide` or the person's words, capture the core user-facing
  functionality and note what was deferred in the report.
{{/if}}
{{#if conformance}}
- Every functional spec that needs scenarios by the rules has its test plain file - conformance tests are on in
  {{plainDir}}, whatever you are told of this chat's own folder - and every scenario has been run on the original, as its
  conformance test will be, from outside through the interface, and holds (unless AGENTS.md, `--guide` or the person's
  words ask for a quick first-guess pass: then skip running scenarios on the original and note that in the report).
{{else}}
- No test plain files, testing scenarios, `***test reqs***` or conformance testing script were written: conformance is
  off in {{plainDir}}.
{{/if}}
- {{#if part}}What this piece captures of the interface is exact{{else}}The interface is exact{{/if}}. Regenerated, the
  software must have the same interface: a library every public function, class and method, with its parameters,
  defaults, results and errors; a server every route, method, path, parameter, body, header and status code; a command
  line every command, subcommand, argument and option - each of its names - with its default, output and exit code; a
  user interface every screen, control, visual presentation and what each does; and for all of them the environment
  variables, configuration files and keys, files read and written, and formats. Check it against the map: the definitions the
  entry points, the callers and the original's tests reach. It is in the interface files, every entry naming the
  functional specs it is for, every func-id named one that exists.
{{#if agentTesting}}{{else}}- {{#if conformance}}The testing scripts are{{else}}The unit testing script is{{/if}} written - submit_capture waits for any still being written.{{/if}}
- Every module parses, every config file in {{plainDir}} parses - a setting changed in a line of its own, every comment
  line kept whole - and {{work}}/report.md says what was captured, the modules in order, their functional specs, what was
  left out and why, every decision, what you were unsure of, and what to do next{{#if earlier}} - piece by piece: this
  piece's added, what it says of the pieces before kept{{/if}}.

Then call submit_capture with the report in a few lines, before you tell the person the {{#if part}}piece{{else}}capture{{/if}}
is done: it waits for the testing scripts still being written in the background, checks the project, and says what is
left - or, once it is done, what to tell the person. Until it says the {{#if part}}piece{{else}}capture{{/if}} is done, it
is not: never tell the person it is, nor sum up the finished capture ahead of it.
