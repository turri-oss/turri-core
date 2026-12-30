<p align="center"><img src="docs/images/turri-banner.gif" alt="turri, beside its mark - the first coding agent with the power of regenerative software: npm install -g @turri-dev/cli - and a pixel jellyfish regenerating, from a polyp on the sea floor"></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@turri-dev/core"><img src="https://img.shields.io/npm/v/@turri-dev/core?label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@turri-dev/core" alt="MIT licence"></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/node/v/@turri-dev/core" alt="Node version"></a>
  <a href="https://discord.com/invite/REJzFmVQfC"><img src="https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white" alt="Join the turri Discord"></a>
</p>

# @turri-dev/core

**turri** is the first coding agent with the power of [regenerative software](https://chadfowler.com/regenerative-software/): you maintain the **memento** in [\*\*\*plain](https://plainlang.org/), and **turri** regenerates the code from it and proves the code conforms to it.

A **memento** is the shared memory of the software: what it must do, the decisions and constraints that shape it, and why they matter. Code is one implementation. The memento defines the set of valid implementations. Keep it current so people and agents can change or rebuild the software long after the original conversation ends.

This is **turri**'s core: everything that decides and does - the session and its chats, the work loop, its pulses and their agents, the sandbox, launch, capture, the ledger, the \*\*\*plain parser, the skills and rules in `genome/` and the standard library in `stdlib/` - built on [pi](https://pi.dev). It has no terminal UI and no command line: it is one interface every front end builds on - **turri**'s CLI, [turri desktop](https://github.com/turri-oss/turri-desktop), an editor's extension - or none, for unattended work. The CLI and turri desktop are moving onto it; until they do, both import turri as `@turri-dev/cli`.

To use **turri**, install the CLI:

```bash
npm install -g @turri-dev/cli
turri doctor
```

## Entries

| import | what |
| --- | --- |
| `@turri-dev/core` | `createTurri`: the session for any front end - its chats, work, launches, sentinel, settings and skills, its typed events and data |
| `@turri-dev/core/plain` | the \*\*\*plain language: parse, check, graph, concepts, highlighting, the standard library |
| `@turri-dev/core/project` | a project on disk with no session: config and settings, a first config, standing and drift, history, the ledger |
| `@turri-dev/core/models` | vendors, Amazon Bedrock, pi's model catalogue, the providers signed in to |
| `@turri-dev/core/system` | the machine: `doctor`, the Node check, the core's version |

```ts
import { createTurri } from "@turri-dev/core";

const turri = await createTurri({ frontend: { surface: "the app's own words for its views", shows: { pulseEnds: true } } });
turri.on("job", ({ job, final }) => { if (final) console.log(job.id, job.status); });
const chat = await turri.chats.open();
await chat.session.prompt("Build the todo app");
```

The package is ESM only, with TypeScript declarations, for Node 22.19 or newer. A front end and the core share one `@earendil-works/pi-coding-agent` peer (1.10.0). The harness uses git and bash. A 0.x release may change the API - see [the core](docs/core.md) for the whole interface and [CHANGELOG.md](CHANGELOG.md) for what changed.

## Working on it

```bash
git clone <this repository> && cd turri-core
npm install
npm run check       # formatting, types, lint, API and the full test suite - calls no model
npm run check:full  # all of the above plus the packed consumer contract
```

The TypeScript runs unbuilt, through Node's own type stripping. To try a change in the chat, link this clone into a clone of the CLI and start it with `NODE_OPTIONS=--conditions=turri-source`, so the core runs from `src/` - see [importing the core](docs/core.md#importing-the-core).

[The core](docs/core.md) is the interface: its entries, the session, the front end, its events, errors and versioning, and the boundary with what only a screen needs. [Development](docs/development.md) has the tests, the source layout and publishing; the other pages in [docs/](docs/README.md) say how each part behaves. Read [regenerating](docs/regenerating.md), [the sandbox](docs/sandbox.md) and [skills and gates](docs/skills-and-gates.md) before changing the harness, and [contributing](CONTRIBUTING.md) before opening a pull request.

## License

turri is open source, under the [MIT licence](LICENSE).

## Experimental: minimal mode

Try it for one session or one regeneration without changing your configuration:

```bash
turri --minimal
turri regenerate app.plain --minimal
turri conform app.plain --minimal
```

Minimal mode gives the chat a shorter brief and an index of authoring rules to read as needed. The coding agent gets five tools and the conformance agent seven. The harness still runs the project's checks. Your model, thinking level and review settings stay the same.

To make it the default, use `/settings --global experimental.minimal true` or add this to `~/.turri/config.turri.yaml` (or `config.turri.yaml` for one project):

```yaml
experimental:
  minimal: true
```

This is **experimental** and off by default. The model may miss a rule or need more turns. Set `minimal: false` to return to the standard profile.

## Experimental: agent testing

```bash
turri --agent-testing
turri --minimal --agent-testing
turri regenerate app.plain --agent-testing
turri conform app.plain --agent-testing
```

The coding agent runs the full unit suite. The conformance agent runs both full suites. Each fixes every bug it finds and repeats testing until it reports a clean round. The harness trusts the agent's report instead of running testing scripts. This is off by default and independent of minimal mode.

To enable it for a project, use `/settings experimental.agent-testing true` or add this to `config.turri.yaml`:

```yaml
experimental:
  agent-testing: true
```

## Experimental: memento search

```bash
turri --memento-search
turri regenerate app.plain --memento-search
turri regenerate app.plain --memento-search --pulse-per-module
turri conform app.plain --memento-search
```

The coding and conformance agents get their assignment, applicable requirements, relevant definitions and scenarios in the prompt. They can search the rest of the pulse's memento in a read-only snapshot with their existing tools. This run-only flag works with automatic planning or whole-module pulses, independently of minimal mode and agent testing.
