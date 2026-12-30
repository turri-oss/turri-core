---
name: refactor-function
description: Refactor a long or complex turri-core function without changing behaviour. Use for requests to simplify, decompose, reduce complexity, or continue the long-function backlog. Write and pass characterisation tests before editing production code, then compare behaviour, measure every helper and tighten the baseline. For a terminology migration alone use rename-codebase.
---

# Refactor one behaviour, tests first

Work from the turri-core root. Follow `CLAUDE.md` and `GLOSSARY.md`. The goal is a behaviour a person or coding agent can find, explain, test and eventually regenerate independently. A smaller entry point alone is not evidence of that.

## 1. Establish the starting point

- Use the requested symbol and file. For “continue”, check the conversation and `.scratch/core-improvements.md` if present. If several targets remain plausible, ask. Work on one target and its directly related nested functions at a time.
- Check `git status --short` and the relevant diffs. The working tree, including uncommitted work, is the reference implementation. Save the affected sources and `complexity-baseline.json` in a fresh ignored scratch directory. Do not reset or stash other work.
- Read the caller, implementation, existing tests and relevant behaviour docs. Identify inputs, outputs, side effects, ordering constraints, failure paths and who owns cleanup. For harness work read the pages named in `CLAUDE.md`.
- Measure the starting files. Replace the example paths; include all new helper files when measuring afterwards. The helper uses the repository's own `measure` function and prints JSON, including compliant functions and nested callbacks.

```bash
node .agents/skills/refactor-function/measure.mjs src/pulses/jobs.ts
```

## 2. Prove the behaviour before changing it

1. State the observable decisions and gaps in coverage. Add permanent Vitest tests under `tests/<library>/`, using the existing entry point. Assert externally meaningful results, events, errors, file changes or ordering rather than helper calls. Keep existing assertions and snapshots intact.
2. For deterministic transformations, record representative outputs from the original in scratch. Use fixed inputs or a seed. Compare exact text, order, fallback notes and relevant collaborator inputs. For asynchronous work use controlled promises, deterministic failures and recording callbacks. Use the repository's scripted agents, never live model calls. For a registry, for example, verify that retrying holds a lane and cancellation cannot let a later job overtake a blocker.
3. **Run the new tests against the original implementation before editing `src/`.** For example, `npx vitest run tests/pulses/jobs.test.ts`. Confirm the intended cases ran. If an expectation is wrong, investigate and correct the test, then rerun. If the original exposes a probable bug, flag it separately rather than changing behaviour during the refactor. Resolve or report any blocker before proceeding.

## 3. Refactor for locality

- Keep the main decision sequence visible. Extract a named responsibility such as choosing a retry, validating a draft or releasing a lane. Prefer a nearby helper; introduce a separate file for a cohesive policy with a clear interface. Keep dependencies explicit and small. Avoid shared mutable bags, forwarding chains and one helper per branch.
- Make it easy to trace one success and one failure from the entry point. Preserve budgets, ordering, cancellation, rollback, `finally` blocks, error types, public interfaces and prompt text. Keep distinct policies separate even when their loops look alike.
- Follow the repository's library boundaries and terminology. For a wider rename use `rename-codebase`. Keep the refactor and any intentional contract changes distinguishable.

## 4. Verify and record

1. Run the same tests and replay any recorded cases. Investigate every difference. Add focused tests for newly independent policies where useful. Run affected callers' suites. Do not refresh snapshots to hide changes.
2. Format touched TypeScript with `npx prettier --write <paths>`. Measure again. Compare the target, nested functions, extracted helpers and total relevant files/bytes. Nested function lengths overlap. Use the limits in `scripts/complexity.ts` (currently 100 measured lines, 20 cyclomatic, 15 cognitive, depth 4, 5 parameters). Avoid trading readability for a score.
3. Run `npm run complexity:check`. If improvements leave stale allowances, run `npm run complexity:update` and compare with the saved baseline. Accept only attributable reductions or removals. Never widen limits or hide a regression under a new name. Report any remaining over-limit responsibilities honestly.
4. Run `git diff --check` and `npm run check:full` on the final tree. Fix regressions and rerun affected checks. Keep paid E2E runs separate. Update the local improvement checklist if present. Do not commit or push unless asked.
5. Report the before/after measurements, tests run on both versions, comparison results, full check outcome, baseline changes and any unresolved differences. Distinguish measured complexity from unmeasured agent comprehension.
