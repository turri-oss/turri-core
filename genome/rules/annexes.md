---
description: Rules for implementation annexes - the exact detail of implementation reqs, kept out of the ***plain prose
---

# Rules for implementation annexes

An **annex** holds the exact detail of an implementation req that is too long or too fine to read in the ***plain -
and nothing else. It is a linked resource under `resources/annex/`, one Markdown file a module. It is **not** a second
place to write implementation reqs, nor somewhere for what fits nowhere: every rule of `impl-reqs.md` still holds.

## What goes where - one test, in order
1. **Keep the intent in `***plain`**, in plain domain words a person reads at a glance: what the software achieves and how it behaves. What nothing needs (internal variable names, private helpers, incidental library calls) goes nowhere, the annex included
2. **Does an implementation constraint fit in one line of plain words with no formulas?** Then it is an implementation req in the ***plain, and that is all:
   `- :Implementation: should be in Python 3.11, with FastAPI.`
3. **Equations of all types, authored visual/content definitions, and dense technical detail go into the annex (or a linked resource under `resources/`) by default.** Whenever exact fidelity needs equations, formulas, rendering or canvas math, coordinate projections, pixel or hitbox offsets, animation frame schedules, timing curves, numerical constant tables, field-by-field transformations, algorithm steps - or user-observable content authored directly in code rather than external asset files (colour palettes, style/theme tokens, inline or procedural graphics/icons, embedded templates or prompts, curated presets and lookup tables) - keep the **intent** in the ***plain (one line in `***implementation reqs***` linking the annex, or a `:Concept:` linking a file under `resources/`, and intent-level prose in `***functional specs***`) and put the exact equations, visuals and structured data in the annex or resource file. Never bury intent in inline formulas inside `.plain`, and never paraphrase user-observable visuals or content so vaguely that regeneration invents different ones

## Equations and rendering detail - BAD vs GOOD

BAD - intent buried in rendering equations, pixel offsets and tick math inside `.plain`:

```plain
# sandworm-rendering
:SandwormRenderer: computes `baseY = Math.round(w.y - cameraY + 24)` and skips drawing when `baseY < -10` or `baseY - 24 > viewHeight + 10`.
- While `w.t < 24`, draws a tremor band near `baseY` (dark crack once `w.t / 24 > 0.55`).
- While `w.t >= 24`, alternates frames via `(w.t >> 3) % 2` across `24 <= w.t < 34` (min 6 px) and `w.t >= 114` (min 5 px) above a 4 px collar.
```

GOOD - readable intent in `.plain`, equations and pixel geometry in `resources/annex/sandworm.md`:

```plain
***implementation reqs***

- :Implementation: takes the exact rendering geometry, timing curves and hitbox equations from the [sandworm annex](resources/annex/sandworm.md).

***functional specs***

# sandworm-rendering
:SandwormRenderer: draws visible :Sandworm: hazards onto the slope canvas in depth order, showing a ground tremor during the warning phase before animating the emerging and submerging worm above an anchored sand collar.
- Off-screen hazards outside the vertical viewport margin are culled without drawing.
```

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
