---
description: Rules for creating and using base modules in .plain files
---

# Rules for base modules

When creating or editing a `.plain` file that uses `base`, or one that is referenced in another `.plain` file's `base` directive, always follow these rules:

## What base does

- `base` attaches the current module to the project's **build chain**: the base module is built first, and its generated code is copied as the starting point for the current module
- The copied code is the base module's **accumulated** output — it already contains the code of all of that module's own ancestors
- The `***functional specs***` of the base module **and of all its ancestors** become visible as **previous functional specs** — this visibility **is transitive** down the whole chain
- Of a base module's definitions, only the concepts listed in its `exported_concepts` are visible; the module's other definitions stay internal. Each exported concept arrives with its full definition text
- Export visibility **is not transitive**: an ancestor's exports are visible only if that ancestor is itself listed in `base`
- The test plain files of a base module stay with that module; the current module never holds scenarios for a base module's functional spec (see `test-plain-files.md`)

## Chain topology

- All modules connected by `base` form a single **tree** with a common root: code accumulates along each branch, and branches never reconverge
- **Diamond joins are prohibited.** A module must not list two base modules from divergent branches — there is no way to merge two divergent codebases into one starting point
- When `base` lists multiple modules, every entry must lie on **one root-to-tip ancestor path**: each listed module must be an ancestor of the deepest one
- The **deepest entry is the attachment point** — it alone determines the build order and the starting code. The other entries add nothing to ordering; they exist **only** to make those ancestors' `exported_concepts` visible
- Branching outward is fine: two modules may each list the same base module, creating independent branches (and therefore independent top modules)

## Tech stack must match (hard rule)

- Because the base module's generated code is copied as the starting point and the coding agent continues building on top of it with a single toolchain, two modules can only be linked with `base` when they target the **same language, framework, and runtime**
- A runtime / network dependency between systems is **not** a reason to use `base`
- Example of the mistake: a React frontend that talks to a Python/FastAPI backend over HTTP must **not** `base: [backend]` — the stacks differ
- Model that pair as two independent root modules (each with its own test scripts) and express the contract through a shared API schema in `resources/` or shared concepts in an imported module (`imports`) — never through `base`

## Building upon but not necessarily extension

- The current module does not need to functionally extend the base module — it may address a completely different concern
- Even so, the two are never independent artifacts: the current module's output physically contains the base module's code, because both are stages of one accumulating codebase
- Use `base` to place a module at the right point in that lineage, whether or not it builds on the base module's functional specs

## Conflict prevention

- The current module's functional specs must not conflict with the functional specs of **any module in its ancestor chain** — all of them are previous functional specs
- The coding agent sees the whole chain's functional specs as prior requirements/context when regenerating the current module
- Review the ancestor chain's functional specs before adding new ones

## Exports are the only visible definitions

- Only concepts listed in a base module's `exported_concepts` are available, and only for modules explicitly listed in `base`
- Each exported concept is available with its full definition text
- Other concepts from base modules are internal and invisible
- To reference a concept exported by an ancestor deeper in the chain, list that ancestor in `base` as well
- If you need shared definitions across branches or stacks, use `imports` for that — not `base`

## File locations

- Modules that use `base` live at the **repository root** — they are functional modules with functional specs
- `base` paths point to other root-level `.plain` modules (e.g., `auth`, `messaging`)
- Never list an import module under `base` — import modules are for `imports` only

## Do not conflate `base` modules with `base-folder`

- `base:` in a `.plain` file's frontmatter names another **`.plain` module** whose generated code and functional specs this module builds on
- `base-folder:` (or `base_folder:`) in `config.turri.yaml` names a **directory on disk** of non-`***plain` seed files - an existing codebase, static assets, prompts, or data (such as `/capture`'s `base/` folder). A chain's bottom module starts from a copy of it. Later code pulses pick up new files at unused paths in the active codebase
- Never list a `base-folder` directory (such as `base/`) under `base:` in `.plain` frontmatter, and never name a `.plain` module in `base-folder:` in `config.turri.yaml`

## Format

```plain
---
base:
  - auth
imports:
  - airplain
description: Module built on top of auth, importing shared definitions
---
```

A module can list multiple base modules **only when they lie on one ancestor path**. Here `messaging` itself has `base: [auth]`, so `auth` is an ancestor of `messaging`; the module attaches after `messaging` and lists `auth` only to see its exports:

```plain
---
base:
  - auth
  - messaging
imports:
  - airplain
---
```
