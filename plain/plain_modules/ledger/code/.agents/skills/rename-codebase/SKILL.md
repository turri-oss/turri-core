---
name: rename-codebase
description: Rename a concept across turri-core, including identifiers, files, callers, tests, prompts and docs. Use for repository-wide renames, vocabulary migrations such as render to regenerate, or tracing an obsolete field through typed and untyped consumers. Distinguish meanings and preserve compatibility. For behaviour-preserving decomposition use refactor-function.
---

# Rename a concept across turri-core

Start at the repository root. Read `CLAUDE.md`, `GLOSSARY.md`, `git status --short` and the relevant diffs. Preserve ongoing work. Apply the user's exact spelling and scope. Do not combine a terminology change with an unrelated refactor.

## 1. Decide what the term means

Write a short mapping of **meaning → old forms → new forms**, including examples that must stay. Use the user's explicit decisions first. Clarify a genuine ambiguity before changing a public or stored contract.

| Meaning | Rename | Keep distinct |
| --- | --- | --- |
| Producing code or tests | `render` → `regenerate`, `rendering` → `regeneration`, `renderer` → `regeneration engine` | Drawing a view, producing a PDF or formatting a prompt, e.g. `PdfRenderer` and `formatPrompt` |
| General description of the software | `spec` → `memento`, `SpecSnapshot` → `MementoSnapshot`, `snapshotSpec` → `snapshotMemento` | A particular functional spec, its func-id and its scenarios |
| Concrete language artefact | `spec diff` → `\*\*\*plain diff`, `renderSpecDiff` → `regeneratePlainDiff` | The literal `.plain` extension and language syntax |

Use `spec` deliberately only for a functional spec of \*\*\*plain. A matching substring is not enough: `spec` in a third-party API, a model identifier or an unrelated English word may have a different meaning. Follow the repository's casing unless the user specifies it. For a lasting vocabulary decision, update the glossary and the root guidance.

## 2. Map the reach before editing

- Search filenames and contents, including case variants, plurals, camel/Pascal case, hyphenated and underscored names. For example: `rg -in 'render|regenerat' src tests scripts docs genome stdlib` and `rg --files --hidden -g '!.git' -g '!node_modules' -g '!dist'`. Include root docs, hidden project instructions, manifests and CI. Inspect matches in context. Exclude scratch copies and generated output from bulk edits.
- Follow the definition through type annotations, object keys, destructuring, inferred returns, re-exports, dynamic imports, string lookups, mocks, fixtures and test helpers. Search for the **new** name too, to catch collisions.
- Identify boundaries: package exports and API reports, event discriminants, persisted records, ledger entries, configuration, tool names, prompt tags and messages. Distinguish private names from data another version or client reads. Keep stable contract values unless migrating them is requested; for intentional changes plan compatibility and add old/new consumer tests before editing. Respect the read-only desktop-host boundary in `CLAUDE.md`.

## 3. Rename end to end

- Prefer symbol-aware edits for code, then scoped text edits for remaining references. Move files without overwriting existing work. Update internal barrels, explicit `.ts` imports, docs links, test descriptions and relevant examples. Preserve each library's ownership and runtime behaviour.
- Check handwritten mocks separately: TypeScript may accept a stub still reading the old property. Derive the relevant fields from the production type where practical. Exercise a non-default value so a silent fallback cannot mask the mistake.
- Review model-facing words in `genome/`, tool registration, allowlists, examples and snapshots together. Preserve unrelated wording and assertions. Only regenerate affected snapshots for intentional text changes and inspect the diff. Never edit `dist/` or rewrite historical data as a search-and-replace shortcut.

## 4. Prove completeness

1. Repeat the old-name and filename searches across the original scope. Inspect every remaining category and explain deliberate exceptions. Check new names for inconsistent casing, duplicated words and accidental substitutions.
2. Format changed TypeScript, run `npm run typecheck` and run the affected Vitest suites, including consumers that pass the renamed data. For an intentional public change follow the API-report procedure in `CLAUDE.md`; do not bless unexpected changes.
3. Complexity allowances are keyed by path and enclosing names. If an over-limit function moved, verify its identity and scores against the original before migrating the exact key. Never increase an allowance or add a duplicate. Use `npm run complexity:update` only to tighten improvements.
4. Run `git diff --check` and `npm run check:full`. Inspect changed and untracked files. Report the actual mapping, intentional leftovers, contract impact and verification. Do not commit or push unless asked.
