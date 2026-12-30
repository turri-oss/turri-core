# The core

turri is two kinds of package. **`@turri-dev/core`** - this one - is everything that decides and does: the session and its chats, the work loop, its pulses and their agents, the sandbox, launch, capture, the sentinel, the ledger, the \*\*\*plain parser, the genome and the standard library, built on [pi](https://pi.dev). **Front ends** build on it: turri's CLI (`@turri-dev/cli`), turri desktop, and any other - an editor's extension, a web service. None is special to the core: each opens the same session, says what it does differently in the same `Frontend`, hears the same events and asks the same methods. With no front end at all, the session works unattended - CI, a scheduled run.

The core draws nothing, prints nothing and exits nothing. It knows no key, panel, widget or spinner; it gives typed data, turri's own words where they are turri's (a launch's text, a pulse's name), and events.

## Memento terminology and migration

A memento is the project's lasting record of requirements, decisions, constraints and their reasons. It defines which implementations are valid. A functional spec is one behaviour under `***functional specs***`; a module is a `.plain` file. Regeneration works from snapshots of the memento.

The following names changed together. Update consumers when upgrading the core:

| Surface | Former name | Current name |
|---|---|---|
| Session and project job details | `SpecGap`, `specGaps` | `MementoGap`, `mementoGaps` |
| `/plain` iterator and section type | `specifications`, `Specifications` | `mementoSections`, `MementoSections` |
| `/project` | `configForSpec` | `configForPlainFile` |
| `/models` | `modelSpec`, `splitModelSpec` | `formatModelChoice`, `parseModelChoice` |
| Run report | `spec_file`, `spec_gaps` | `plain_file`, `memento_gaps` |
| Agent tool and skill | `report_spec_gap`, `debug-specs` | `report_memento_gap`, `debug-memento` |

A conflict between two functional specs still uses `report_spec_conflict`. The `renamed` event's `spec` identifies the functional spec whose func-id or scenario-id changed. Existing `.plain` syntax and committed code and conformance records require no migration.

## The five entries

| entry | what | needs a session |
| --- | --- | --- |
| `@turri-dev/core` | the session (`createTurri`), its events, the data they carry, `TurriError`, and turri's words for its data (`launchText`, `pulseName`, `didNotPass`, `pulseCost`, `formatDuration`, `describeAgents`, the memento map's `rungOf`, `focusOf`, `countOf`, `lineDiff`) | yes |
| `@turri-dev/core/plain` | the \*\*\*plain language: parse and check it (`checkPlainFile`), the graph, concepts, highlighting (`HighlightState` is opaque), the standard library's stacks, a diff's place in a memento - with no pi loaded, for an editor that only reads \*\*\*plain | no |
| `@turri-dev/core/project` | a project on disk: the files that make it, as turri reads them (`projectFiles`: its modules, import modules, test plain files and config files; `configFilesOf`), a module checked in it (`checkModule`, `checkModules` - the language's check, then its config files, the steps of adding tests it skipped and its base folder, as `turri parse` checks), its config read, its settings' catalogue and edits (`configSettings`, `readSetting` by key and type), a first config (`initConfig`), how far its modules are built and what drifted (`projectStanding`, `readDrift`), each one's lineage by its name (`historyLog`, `historyShow`), the ledger of what turri did, the last run's chats (`lastRun`), a launch of its own (`launchModule`), the code exported (`exportCode`), where turri opens from the folder it is started in (`openProject`, `projectPlaceFor`) and where it keeps its own (`turriDirOf`) | no |
| `@turri-dev/core/models` | the vendors' pairs, Amazon Bedrock's makers and geographies, pi's model catalogue, model choices, the providers signed in to | no |
| `@turri-dev/core/system` | the machine: `doctor({ dir?, models?, overrides?, env? })` (each check named; with `dir` the project too, with `models` its models asked for a word, `overrides` models of the caller's own in place of the config's), the Node check, what an agent's command would change on it, the core's version - with no pi loaded until `doctor` runs, so `coreVersion()` is quick for a `--version` | no |

Nothing else is importable: a private path is `ERR_PACKAGE_PATH_NOT_EXPORTED`. Every type a public signature reaches has a public name. ESM only.

## The session

```ts
import { createTurri } from "@turri-dev/core";

const turri = await createTurri({
  frontend,                                  // what the front end does - none: unattended
  client: { name: "turri", version: "0.5.0", mode: "chat" },  // who runs turri, and how: the banner shows it, the ledger and run reports record it
  overrides: { codingModel: "anthropic/claude-haiku-5-5:low" },  // this session's own config values
  onEvent: (event) => {},                    // a listener from the moment it opens
});
try {
  // ...
} finally {
  await turri.dispose();                     // or `await using turri = ...` where the runtime has it
}
```

One session a process, on the project in the process's working folder: a second `createTurri` while one is open throws `session-open`. Several projects in one process - a `cwd` option - is a later step, which will add to this and change nothing in it. Which folder that is, from the one turri is started in, every front end asks the core first ([where turri opens](#where-turri-opens)).

### Where turri opens

A person starts turri anywhere - in a project, in a codebase of theirs, in a folder of either - and never moves it by hand. Before it opens a session, a front end asks `openProject(dir)` (`@turri-dev/core/project`) where, and moves its process there (`process.chdir`):

```ts
import { openProject } from "@turri-dev/core/project";

const opened = await openProject(startedIn);   // { dir, found, codebase?, note? }
process.chdir(opened.dir);
const turri = await createTurri({ frontend, client });
// opened.note: what to tell the person - shown where the front end shows such things, under the banner in the terminal
```

`found` says how, in this order:

- `plain-folder` - the folder's `plain/` is a project (its config is there): a codebase's own project;
- `project` - the folder is a project, by its config or `plain_modules/`, or is inside one - a folder of its import modules too;
- `built-into` - the folder is inside the codebase of a project in a `plain/` above it - the one it builds into (`build-into:`), or is captured from (`capture-from:`): that project;
- `plain-folder`, `project` - the folder's `plain/` holds \*\*\*plain with no config yet, or the folder itself does;
- `set-up` - none of these, and the folder holds files: it is a codebase, and its project is set up in its `plain/`, new or empty - a config.turri.yaml saying `capture-from: ..`, so `/capture` there captures the codebase and every module is regenerated in `plain_modules/`, the codebase never written - and naming no models: the person's global config's (`turri login --global`), which `note` says to write when it names none. `openProject(dir, { buildInto: true })` - `turri --in-place` - says `build-into: ..` too, so every module is built in the codebase itself, on the code there ([building into a folder](regenerating.md#building-into-a-folder));
- `none` - none of these, and the folder is empty - a project started from nothing, built where turri is - or is the home folder or the disk's root: turri opens where it is, setting nothing up. So does a codebase whose `plain/` holds files of the person's and no project: no project is set up over them, and `note` says so.

Another tool's `config.yaml` makes no project. The home folder and the disk's root are never looked in for a project above. `projectPlaceFor(dir)` says the same without writing anything - for `set-up`, the `plain/` it would set up - for a host that asks the person first. `codebase` is the project's codebase - the folder it builds into, else the one it is captured from - and `buildsInto` whether it builds into it. Asked to build into it (`buildInto: true`), a project captured from a codebase and building into none is made to - `build-into:` written as `capture-from:` names it - unless modules are built in `plain_modules/` already, which `note` says; in a folder that opens as `none`, it does nothing, and `note` says so; `note` says what was found or done, in a line or two, and is none when turri opens where it was started, as it found it. Such a project keeps turri's own folder, `.turri/`, at the codebase's root (`turriDirOf`).

**Minimal mode.** `createTurri({ overrides: { minimal: true } })` selects the experimental minimal chat, coding and conformance profiles for this session, just like `turri --minimal`.

**Memento search.** `createTurri({ overrides: { mementoSearch: true } })` selects [focused tasks and read-only snapshots](regenerating.md#experimental-memento-search) for this session.

**Agent testing.** `createTurri({ overrides: { agentTesting: true } })` selects [agent-reported testing](regenerating.md#experimental-agent-testing) for both pulse agents, independently of `minimal`.

**Options.** `frontend` (below); `client` - the front end's `name` and `version`, its `commit` and `changed` when it runs from a clone, and `mode`, its own word for how it runs turri this time (`chat` in a terminal, `regenerate` for a command run unattended, `host` in a desktop app), which the ledger's `run.started` records - the core cannot tell a terminal from an app; without one it is `frontend`, or `unattended` with no front end; `overrides` - `harnessModel`, `codingModel`, `judgeModel` (`provider/model-id[:thinking]`), `review`, `mutationTesting`, `debug` - read in the project as config.turri.yaml's keys, a `models:` entry still winning over them, cleared as the session closes, and a key set with `/settings` dropping the session's value for it; `persist` - keep the open chats in `.turri/chats.json` for `chats.restore("last")`, on by default with a front end; `agentDir`, `sessionDir` - pi's folder and where managed chats are saved; `captured` - opened in the project a capture wrote, as the front end heard `captureDone`: its first chat shows the capture's report (`CAPTURE_REPORT_MESSAGE`, its agent reading it too), or the summary when there is none; `onEvent`.

**`chats`.** `list()`, `get(id)`, `focused()`, `focus(id)` - the chat the person looks at, where a pulse a closed chat asked for is told; `open({ sessionFile?, title?, focus? })` - a fresh chat or a saved one, focused unless `focus: false`, at most nine (`chat-limit`), and none without a front end (`no-chat`); `adopt(session)` - a pi session the front end made with `turri.extension` in it, as a chat; `restore(run?)` - a run's chats, the last one by default, except those open already; `close(id)`; `onHarnessModel()`. A `Chat` has `id`, `info()`, `session` (pi's `AgentSession`: prompt it, subscribe to it, set its model), `entries()`, `stop()` - its turn, a command, a compaction or a retry stopped, `idle` when it did nothing, never the session ended - `decline()`, every question it asks declined - and `outOfReach()`. A handle to a closed chat throws `chat-closed`.

**A person's chat runs on `harness-model`**, read from the config each time: put on it as it starts - fresh or reopened - and again when `harness-model` changes, whoever changes it; a model the person chooses in a chat holds until then. While `harness-model` cannot be reached - no such model here (`why: "unknown"`), its provider not signed in (`"signed-out"`), or config.turri.yaml does not parse and names no model for certain (`"config-invalid"`, with the file's `problem`; while it does not parse, the chat runs on the model its `harness-model:` line or `models:` block still names for certain, so it can put the file right - see [a config that does not parse](config.md#a-config-that-does-not-parse)) - the chat sends nothing to a model, never pi's own choice of model instead - the first provider with credentials, billed unseen. Its commands run; what is typed is refused and said; and the chat is put on turri's own stand-in, `turri/nothing-sent`, which sends nothing anywhere, so a turn started any other way - a front end's own message (`session.sendCustomMessage` with `triggerTurn`), a command's, a pulse's end - ends at once with the same words, nothing sent. pi lists `turri/nothing-sent` among its models only while a chat is on it, and a chat the person puts on it is put back; back in reach, a chat goes onto `harness-model` - or, with it unset, back to the model it was on. `chat.outOfReach()` says what and why, an `outOfReach` event says it as it changes - as the config changes too, looked at each second, with no turn - and `chats.onHarnessModel()` - after the person signs in - puts every chat that can be on it. The sentinel's chat runs on `models.sentinel`, and none of this is its.

**`work`.** `status()` - each codebase, this session's pulses, those planned, and `busy`; `jobs()`, `job(id)`; `standing(files?)`; `map({ refresh? })` - the memento map, its items marked, read at most every second - and, for a front end that shows it (`shows.map`), sent as a `map` event as it changes; `history({ runs? })` - earlier sessions' pulses; `lookAhead(plainFile)` - planned as regenerate would, the plan held, the next pulses' prompts, nothing started; `regenerate(request)` and `conform(request)` - `plainFile` (else config's `module`), `funcIds`, `fromScratch`, `separately`, `model`, `chat` (told when it ends), `startOver` - the answer when a codebase must be started over: `true`; `false`, the rest of the chain regenerated without it; `"ask"`, the person asked through the front end; or a function asked for this run alone, `({ title, body, codebases })` to `true`, `false` or undefined; absent or unanswered, the run ends incomplete at once, saying why, `report` (a run report file), `exportTo` (the code exported as it ends), `signal` - each resolving to `{ planned, done }`, `done` the verdict once nothing more can start: `completed`, `failed`, `incomplete` or `stopped`, with every job, those that failed and the codebases unfinished; `halt({ pulse } | { launched })`. What they refuse is a `TurriError`: `config-invalid` while the config does not parse; `not-found` for a functional spec named that is not in its module; `testing-steps` for conformance tests asked for while a step of adding them is still to take - its `testingSteps` the module and the steps, in their order, of `test reqs`, `conformance testing script` and `scenarios`, its message the next step, for the chat to take as /conform has it take them; `refused` for the rest. These call what the chat's own regenerate and conform tools call (`src/work.ts`), so the two never differ. A session's work loop needs no chat: without one, the coding model builds and the harness model plans, as the config names them.

**`launches`.** `list()`, `running()`, `launch(plainFile?, { chat?, guidance?, inModule?, again?, onOutput?, signal? })` - resolving when it ends, or when the newer launch that took its place as it waited ends; `onOutput` hears the launch agent's words as they stream, its own and its replacement's; `signal` stops it and what it started - and `followLogs(onLine, { signal })`. **`notices`.** `list()`, `answer(id, answer)`. **`sentinel`.** `check(request)`. **`settings`.** By their keys as config.turri.yaml writes them (`SettingKey`), each value its type (`SettingValues`: `review` a boolean, `max-specs-per-pulse` a number, `agent-env.files` a list, `models.coding` a `provider/model-id[:thinking]`). `get(key, { module?, global? })` - undefined when unset, `config-invalid` when the file has a value its kind cannot take - `set(key, value, { module?, global? })` - undefined unsets it; checked as `/settings` checks what is typed (`refused`, with why), written through the same path as `/settings` (`global: true` into `~/.turri/config.turri.yaml`, as `/settings --global`), and what turri fixed at its start changed now: a model the session was opened with gives way to the file's, how many pulses run at once - `choices(key, typed?)` and `turnOnConformanceTests(plainFile?)`, the person's decision, written where the module's value comes from. **`skills`.** `list()` - each skill with its `steps`, each with the review `gate` after it (`rubric`, `judges`, `quorum`, `onFail`, `maxRetries`, `continuous?`) - and `run(skill, { plainFile?, context?, model?, signal?, onReport? })` - `skill` one by name, turri's own or the project's, or `{ dir }`, the skill in a folder with a SKILL.md (`not-found` for neither, `refused` for one that does not parse) - its questions and review gates put through the front end, its progress as `skillProgress` events, and what it says as it goes to `onReport` (`SkillReport`: `start` with its steps and gates, each `step` tried, the `artifact` it left, the reviewer reading along (`livePass`, `liveReview`), the `gate` and how many judges, each `judge`'s verdict, and the gate's `outcome` - `advance`, `retry`, `escalate`, `abort` - with its critique) - resolving to whether it got through its gates (`ok`), each step's artifact, the last one's, and `runDir`, the run's folder, where they are and what an interrupted run resumes from. `spending()` and `dispose()`.

## The front end

Every member is optional; a front end says only what it does differently.

| member | what it does |
| --- | --- |
| `surface` | where the person watches turri's work, in the front end's own words: told the model, which otherwise names no key, panel or view. The terminal says regen and ctrl+h here; a desktop app its views |
| `extensions` | the front end's own pi extensions, built into every chat after turri's: its renderers, tools, commands and keys |
| `ask(question, { chat?, signal })` | a question - ask_user's, a skill's interview, a review gate's, a start over's: `{ kind: "select", title, options, context?, at? }` or `{ kind: "input", title, context? }` - resolving to the answer, undefined for none; `chat` the chat that asks, none for a question outside any chat (`skills.run`, `work`'s start over with no chat named); `signal` is aborted when the question is over without it, declined or its turn stopped. Without it, a chat with a screen asks in pi's own dialogs |
| `sessions` | where the chats' pi sessions are made: `{ kind: "managed", ui? }` - turri makes and disposes them, `ui(chat)` the pi UI context a chat's extensions call - or `{ kind: "external", create, show?, release? }` - the front end makes them on its own pi runtime with `turri.extension` built in before `create` resolves (else `extension-not-built`), shows a chat when turri asks, and lets them go itself - or `{ kind: "none" }`: the front end has no chats - a command at a terminal that answers questions and prints the events - so no chat opens (`no-chat`), the sentinel neither. Default: managed |
| `reveal(target, { chat })` | the person asked to see something the front end shows - `/pulses`: true when it shows it, else the chat lists it |
| `openPiSettings()` | pi's own settings, the last entry of `/settings` |
| `signIn(provider)` | the front end's own sign-in to a provider - pi's dialog in the terminal - which `/login` opens after the models are chosen, and `/login <provider>` alone: true once opened. Without it, `/login` says what to set |
| `systemPrompt(prompt, { chat })` | the last word on a chat's whole system prompt |
| `shows: { pulseEnds?, notices?, map?, files? }` | what the front end shows the person itself, from the events: pulse ends and the sentinel's conclusions - the chat's agent is told them with no turn of its own - notices, which a chat then never puts as a question, the memento map, which the session then watches - its files each second, its marks as the work moves - sending `map` as it changes, and the files that make the project, which it looks at each second, sending `files` as they change. It changes what turri does, never what it records: a pulse's end, a notice and a conclusion are appended to the chat's transcript whatever `shows` says (`turri_job`, `turri_notice`, `turri_sentinel_concluded`), and a front end that shows them elsewhere - an inbox - draws those entries in the transcript as well, or not at all |
| `sentinel: { tools?, surface? }` | the sentinel's own tools beside turri's - a front end's browser - and where the person watches it use them |

**pi's print mode** makes its one session itself, with `turri.extension` built in, and hands it to no extension: the front end that runs it adopts it (`chats.adopt`) - pi's `AgentSession.prototype.bindExtensions` is where print mode binds it - in a session with no front end, so the chat has its title, its entries and its cost in `spending()`.

**No front end** is unattended: no chats, the sentinel never opens, nobody is asked - a start over is what `startOver` says, a function of the caller's asking whoever it likes, and otherwise refused with why, never waited on.

Whatever the front end, the same rules hold: turri appends its entries to a chat's transcript (a transcript is a record; whether to draw one is the front end's choice), a chat is marked unread when something happens in it out of sight, its `"question"` status is turri's own pending asks, and what turri says outside any transcript is said in the chat shown and sent once - as a `notification`, or as the event of its own that tells it (`incident`, `orphansStopped`).

## Events

`turri.on(type, listener, { signal? })` hears one type, `turri.on(listener)` every one; both return what stops hearing. `turri.events({ signal? })` is the same stream as an async iterable, ended as the session is let go. Events are plain data, safe to `structuredClone` and send to another process - snapshots, never live objects or pi sessions. Dispatch is synchronous, in the order things happen; a listener that throws reaches `process.emitWarning` (`TURRI_LISTENER`), never turri or another listener.

| type | when | carries |
| --- | --- | --- |
| `chats` | a chat opened, closed, renamed, started or stopped working or asking | `chats` |
| `chatSession` | a chat's pi session replaced under the same id - the sentinel's fresh conversation | `chat` - read `chats.get(chat).session` |
| `entry` | turri appended an entry or sent a message to a chat | `chat`, `entry` |
| `notification` | turri said something to the person outside any transcript - but what an event of its own tells (`incident`, `orphansStopped`), which is said in the chat shown and not sent again | `chat?`, `text`, `level` |
| `job` | a pulse started, moved on, or ended | `job`, `final` - ended and not run again as another |
| `plan` | what is planned changed, no pulse changing | |
| `launch` | a launch asked for, started or ended | `launch` |
| `launchOutput` | a launch's agent said more, as it streams - each `text` follows the one before | `launch` (its id), `codebase`, `text` |
| `map` | the memento map changed, while the front end shows it (`shows.map`) | `pages` |
| `files` | the files that make the project changed - one added, removed or written - while the front end lists them (`shows.files`) | `files` (`ProjectFiles`: `modules`, `imports`, `testPlainFiles`, `config`, as `/project`'s `projectFiles` reads them), `config` - whether a config file was among what changed: the settings to read again |
| `notice`, `noticeOver` | put to the person; answered, dismissed or superseded - `job` or `check` filled in when the sentinel was checking one | `notice` |
| `concluded` | the sentinel done with a pulse or a check | `chat`, `conclusion` - with `tryIt`, how the person tries what was tested as its launch said it (where it runs, or the commands to run a CLI or library from `dist/<module>`), for a front end to show with it |
| `skillProgress` | a foreground skill's place in its phases; null as it ends | `chat?`, `progress` |
| `captureDone` | the capture a chat was doing is done - its agent ended it with `submit_capture`, which checked the project, this run's report among it - and the turn that ended it is over; once a run, never for a turn that ended part-way or was stopped | `chat`, `root` - the codebase - `plainDir` - the project it wrote - the agent's `summary`, `report` - this run's, a Markdown file - and `what`, the person's words, for a piece of the codebase they named; none when the whole codebase, or the rest of it, was captured |
| `captureProgress` | how far the capture a chat is doing has got, as its agent says it with `capture_progress`; null once the turn that ended it is over | `chat`, `progress` (`CaptureProgress`: `root`, `plainDir`, `phases` - each a `title` and its `share` of the work - `current`, zero based, -1 before the first and `phases.length` once done, `done` of `total` in it, `doing`, `fraction` of the whole from 0 to 1, `working` - false while the agent's turn is over - and `started`) |
| `incident` | a provider failing and waited out, a turn turri ended itself | `text`, `event` |
| `spending` | what the session spent changed | `spending` |
| `outOfReach` | a person's chat cannot be on `harness-model` now - and sends nothing to a model - or, `null`, it can again | `chat`, `outOfReach`: `why` - `unknown` or `signed-out`, with `model` and `provider`; or `config-invalid`, with `problem`, config.turri.yaml's line and what is wrong there |
| `failure` | turri's own healer, a provider, the history or the planner failed | `what`, `text`, `run`; `job`, `module`, `chat` when it was in a pulse; for a provider, `transient` - waited out (said already as an `incident`) or, `false`, for good |
| `renamed` | a func-id or scenario-id renamed in a module's records | `what`, `from`, `to`, `spec` (the functional spec identifier) |
| `orphansStopped` | a killed turri's process groups stopped as the session opened (hear it with `onEvent`) | `count` |

## The transcript's entries

What the core keeps in a chat besides its messages - the entries it appends and the custom messages it sends - is typed in `src/chat-entries.ts` and exported: `ChatEntryMap` (each entry's `data` by its `customType`), `ChatMessageMap` (each message's `details`), a constant for each type, and `ChatEntry`, their union. `isChatEntry(record)` tells turri's records in a pi transcript, safe as an array filter: its type is turri's and what it carries is that type's, field by field - a field it does not know is let through, one missing or of another type is not; `isChatEntryOf(record, customType)` narrows to one. A field a later turri added is optional, as a chat saved earlier lacks it.

| type | constant | appended or sent | data |
| --- | --- | --- | --- |
| `turri_banner` | `BANNER_ENTRY` | once a chat, at its first `session_start` | `BannerData`: who runs turri (`name`, `version`, the clone's `commit`), skills that failed to load, the sandbox, what turri says of the config files |
| `turri_command_outcome` | `COMMAND_OUTCOME` | an entry: what a slash command showed the person; a message (`display: false`): what the conversation is told of it | `CommandOutcome` |
| `turri_btw` | `SIDE_ENTRY` | a side question (`/btw`) answered | `{ question, answer }` |
| `turri_skill_message` | `SKILL_MESSAGE_ENTRY` | a message the person sent while a skill ran | `{ text, skill }` |
| `turri_exchange` | `INTERVIEW_ENTRY` | each question of a skill's interview, answered | `Exchange` |
| `turri_job` | `JOB_ENTRY` | a pulse's end, in the chat told of it; and a message its agent is told by | `JobAnnouncement`; `JobRef` |
| `turri_history` | `HISTORY_ENTRY` | `/lineage` | `{ module, text }` |
| `turri_notice`, `turri_notice_over` | `NOTICE_ENTRY`, `NOTICE_OVER_ENTRY` | a notice put in the chat; one over | `Notice`; `{ state, summary }` |
| `turri_sentinel_concluded` | `CONCLUDED_ENTRY` | the sentinel concluded a pulse or check: an entry, and a message the chat's agent is told by | `Conclusion` |
| `turri_skill_run` | `SKILL_RUN_ENTRY` | a background skill's end: an entry for one that did its work, a message for one that did not | `{ text }`; `{ skills, runs }` |
| `turri_capture` | `CAPTURE_MESSAGE` | a message: the brief of a [capture](capture.md) the person started with `/capture`, which the chat's agent carries out | `{ root, plainDir, started }` - `started` when this run began |
| `turri_capture_report` | `CAPTURE_REPORT_MESSAGE` | a message, in the first chat of a session opened with `captured`: the report of the capture that wrote the project, which the chat's agent reads too | `{ report }` - the report's path |
| `turri_version`, `turri_milestone`, `turri_jobs` | `VERSION_ENTRY`, `MILESTONE_ENTRY`, `JOBS_LIST_ENTRY` | by an earlier turri only - chats it saved have them | |

The messages a chat's agent is sent, unseen: `SPEC_CONFLICT_MESSAGE`, `SENTINEL_PULSE_MESSAGE`, `SENTINEL_CHECK_MESSAGE`, `SENTINEL_RESUME_MESSAGE`, `JOB_LANDED_MESSAGE`, `NOTICE_ANSWER_MESSAGE`, `LAUNCH_MESSAGE`.

A pulse's `Job.details` is `JobDetails`: `passed`, `landed`, `skipped`, `stoppedAt` (where its gate stopped one that did not pass), `notBuilt`, `story`, `mementoGaps`, `commit` - kept on a job that failed for good too.

## Errors

A call that cannot be made as asked throws a `TurriError` with a `code`: `config-invalid`, `refused`, `testing-steps` (with `testingSteps`), `chat-limit`, `no-chat`, `chat-closed`, `not-found`, `extension-not-built`, `session-open`, `aborted`; its `cause` is what it came from. An outcome that is expected - a notice already over, a check refused, a chat idle when stopped - is returned, never thrown. Tell one with `isTurriError(error, code?)`, not `instanceof`: a front end and a package it depends on may each have their own copy of the core.

## The boundary

What only a screen needs is the front end's. `tests/architecture/terminal.test.ts` reads every file under `src/` by its syntax - a comment or a string that names one is not a crossing - and fails on any of these, naming the file and line:

- **pi-tui**, anywhere in the core - type imports, re-exports, a dynamic `import()` or `require` included. A front end measures text and draws; the core reports progress as data.
- **pi's terminal**, from `@earendil-works/pi-coding-agent`: its interactive mode and runtime, CLI, components, editor, borders, key hints and themes - imported or re-exported by name, as a type, a namespace member, destructured or dynamically. Re-exporting all of pi crosses it too: a front end imports its pi peer itself.
- **What only a screen does**: `registerEntryRenderer`, `registerMessageRenderer`, `registerShortcut`, `setFooter`, `setHeader`, `setEditorComponent`, `onTerminalInput` and a ui's `custom`, however they are read. One core file passes one on, doing nothing of its own with it, and is let by there alone: `chats.ts` hands pi's `registerShortcut` a handler run in the chat's scope (`scopedToChat`) - a front end's extension registering a key in a chat.

The core may call `ctx.ui`'s abstract methods - `notify`, `select`, `input`, `confirm`, `setStatus`, `setWorkingMessage` - which any front end answers. A seam a front end needs is a member of `Frontend`, an event or a method of the session - never a copy of the core's state or logic in the front end.

## Importing the core

Node's package export map is the import boundary, for an installed package and a linked clone alike. The JavaScript and declarations are ESM; `moduleResolution` `node16`, `nodenext` or `bundler` reads them. The core finds its genome, standard library and prompts beside its own files (`import.meta.url`): a bundler keeps the package external rather than bundling it. Importing an entry changes nothing of the process: turri sets its exit and signal handlers - which stop the process groups it started - only once it starts one, so `sideEffects` is `false`. pi, which every entry but `/plain` loads, sets its own as it is imported.

**pi is a peer.** The core and its front end share `@earendil-works/pi-coding-agent` at the exact version in `package.json`: a chat's `AgentSession` is pi's, a front end's extension is built into pi's sessions, and a prototype patched in one must be the one the other runs. pi's types are in the core's, so a pi upgrade is a breaking release of the core. When developing with `npm link`ed checkouts, make both resolve pi to the same installation.

**A clone runs its sources.** Each entry has a `turri-source` condition pointing at `src/`: a front end started with `NODE_OPTIONS=--conditions=turri-source` runs a linked core clone unbuilt; without it, Node loads `dist/`.

## Versioning

The surface is 0.x until the front ends that build on it - the CLI, then turri desktop - run on it: each migration may change it. `api/<entry>.api.md` is each entry's declaration report; `npm run api:check` fails on any change to it, `npm run api:report` writes the change for review, and `CHANGELOG.md` says what changed and why. A breaking change bumps the minor version while 0.x.
