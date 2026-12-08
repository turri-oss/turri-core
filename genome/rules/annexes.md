---
description: Rules for implementation annexes - the exact detail of implementation reqs, kept out of the ***plain prose
---

# Rules for implementation annexes

An **annex** holds the exact detail of an implementation req that is too long or too fine to read in the ***plain -
and nothing else. It is a linked resource under `resources/annex/`, one Markdown file a module. It is **not** a second
place to write implementation reqs, nor somewhere for what fits nowhere: every rule of `impl-reqs.md` still holds.

## What goes where - one test, in order
1. **Is it an implementation req at all?** How, not what - something the code must do this way. What the software
   does is a functional spec or the interface (`interface-files.md`); what nothing needs is nowhere, the annex included
2. **Does it say in a line of plain words?** Then it is an implementation req in the ***plain, and that is all:
   `- :Implementation: should be in Python 3.11, with FastAPI.`
3. **Only when its exact detail would bury the reqs around it** - a field-by-field JSON transformation, a table of
   codes, an algorithm's steps, the layout of a format the code writes - the decision stays in the ***plain as one
   line naming its concept, and the detail goes in the annex, under that concept

## Every section is keyed by an id the ***plain has
- A section's `##` heading is a concept - the detail of a req about it, `:Implementation:` for the whole module - or a
  func-id - how one functional spec is implemented
- A concept section's concept is named by an implementation req in the ***plain; a func-id section's functional spec
  exists. A section nothing in the ***plain points at does not belong in the annex
- No text outside a section

## Linked once, from the implementation reqs

```plain
***implementation reqs***

- :Implementation: should be in Python 3.11, with FastAPI.

- :Implementation: takes the exact detail of the reqs below from the [tasks annex](resources/annex/tasks.md).

- :ProviderTask: is turned into a :Task: by a mapping of its own before it is stored.
```

```markdown
## :ProviderTask:
A provider's task is flattened into a :Task: field by field:

| Provider field | Task field | How |
|---|---|---|
| `attributes.summary` | `title` | trimmed |
| `attributes.due.utc` | `due` | the date of the UTC timestamp |
| `relationships.labels.data[].id` | `tags` | in order, duplicates dropped |
| `meta.rev`, `links` | - | dropped |
```

## Authority and reach
- An annex binds as the implementation reqs do: it is their detail, never a suggestion
- Like implementation reqs, it stays in its module: `requires` never passes it on
- It is as concise as the ***plain (`concise-specs.md`): an annex that reads like the code told in prose is at the
  wrong level
