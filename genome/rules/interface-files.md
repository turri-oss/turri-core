---
description: Rules for interface files - the exact interface of the software, kept out of the ***plain prose
---

# Rules for interface files

The ***plain says what the software does in prose a person reads. What a caller sees **exactly** - every route,
command, option, parameter, field, status code, exit code and message format - is in **interface files**, linked
resources under `resources/interface/`. The prose stays short; the interface stays exact.

## One file a surface
- A surface is one way in: an HTTP API, a set of messages or websockets, an RPC service, a GraphQL schema, a library's
  public API, a command line, a screen of a user interface, a configuration file, the environment variables
- Each surface is **one file**, defined by **one concept** whose definition links it - the module that owns the
  surface defines it, an import module when several modules use it:

```plain
***definitions***

- :TasksApi: is the HTTP API, exactly as [tasks API](resources/interface/http.openapi.yaml) describes it.

- :TasksCli: is the command line, exactly as [tasks CLI](resources/interface/cli.md) describes it.
```

- Functional specs use the concept and name the entry in prose; they never link the file again (`linked-resources.md`):

```plain
# add-task
A :User: adds a :Task: with `POST /tasks` of :TasksApi: or `tasks add` of :TasksCli:.
- A :Task: with the title of one that is open already is refused.
```

## In the surface's own standard
- Use the surface's standard format where there is one, so people and tools already read it:

| Surface | Format |
|---|---|
| HTTP | OpenAPI 3.1 (`.openapi.yaml`) |
| Messages, websockets | AsyncAPI 3 (`.asyncapi.yaml`) |
| RPC | `.proto` |
| GraphQL | SDL (`.graphql`) |
| Library | the language's own declarations: `.pyi`, `.d.ts`, a C header |
| User interface | a Playwright ARIA snapshot a screen (`.aria.yaml`: YAML of roles and names), a PNG for the look |
| Configuration, data files | JSON Schema (`.schema.json`) |
| Command line, environment variables, anything else | Markdown, a `##` heading an entry |

- An interface file the codebase has already - an `openapi.yaml`, its `.proto` files - is used as it is, never
  written again
- A Markdown interface file gives each entry its heading and, under it, the exact facts - for a command: its usage
  line, a table of its arguments and options with each one's default, what it prints, its exit codes

## Each entry names its functional specs, by func-id
- Every entry - an operation, a command, a function, a screen, a variable - says which functional specs it is for, so
  it is never ambiguous which part of the interface belongs to which functional spec
- Put the func-id where the format keeps data of its own, so the file stays valid in its standard:

| Format | Where |
|---|---|
| OpenAPI, AsyncAPI, JSON Schema | an `x-func-id` key on the entry |
| `.proto`, GraphQL, `.pyi`, `.d.ts`, ARIA snapshots | a `func-id:` comment on the line above the entry |
| Markdown | a `func-id:` line right under the entry's heading |

- The value is a func-id, or a list (`[add-task, import-tasks]`); a functional spec of another module is
  `<module>:<func-id>`
- Every func-id named must be a functional spec that exists; rename or delete a functional spec, and its func-ids in
  interface files change with it
- What no single entry is for - shared schemas, the error body, the server's base URL - carries no func-id: it belongs
  to the entries that refer to it

```yaml
paths:
  /tasks:
    post:
      operationId: addTask
      x-func-id: add-task
```

```markdown
## tasks add
func-id: add-task

`tasks add <title> [--due <date>]`

| Argument or option | Default | Meaning |
|---|---|---|
| `<title>` | - | the task's title, at most 200 characters |
| `--due <date>` | none | the due date, `YYYY-MM-DD` |

Prints the new task's id. Exits 0 when the task is added, 2 when it is refused.
```

## What stays in the ***plain
- Interface files hold only what a caller sees: names, shapes, codes, formats. Behaviour - what an operation does,
  when it refuses, what it changes - stays in the functional specs and their scenarios
- A short interface - a command with one option, a single environment variable - is said in the functional spec
  itself; an interface file is for what would bury the prose
