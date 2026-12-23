# Verifying a regenerated turri library

1. Review the library's public promises. Add missing examples in the sibling `turri-e2e` checkout and run them against the reference before capture. Use the public SDK, CLI or both. Check outcomes a consumer relies on, including error codes or wording only where contractual. Do not encode internal call paths, private helpers or file layout in acceptance tests.
2. Capture the next piece with turri and review its memento. Use `plain_modules/`, with `build-into:` unset.
3. From the core root, run `./plain/scripts/verify-regeneration.mjs <top-module>`. Pass the name of the **top** module, not a list of libraries. The default is ordinary incremental regeneration. Use `--from-scratch` to rebuild that module, or `--existing` to verify its last committed `.plaingit` output without regenerating. Add `--sanity-only` to stop before live E2E.

The script starts from the core's committed HEAD, not the live working tree. It snapshots the sibling CLI and E2E working files, including uncommitted scenarios. The three checkouts must be neighbours. Node, npm, Git, tar, the fixture toolchains and model credentials must be available. Both regeneration and the full E2E run can spend money.

The candidate supplies the complete `src/<library>` and `tests/<library>` directories for each implemented library in its cumulative build. A resource-only directory such as the parser grammar does not count. The rest of the checkout, including the build scripts, API baselines and architecture checks, stays at HEAD. The script runs `npm run check:full`, then the full E2E suite with `E2E_STRICT=1` against the same candidate via the SDK and CLI. A failed stage stops the run. Only a final `passed` is acceptance; `sanity-only` is not.

Each run writes `.scratch/verification/<module>-*/summary.json` and stage logs. The disposable checkout is removed afterwards. `copy-module.mjs <top-module> <library>` is the separate **live** replacement command; it overwrites both directories, including local edits. Verification uses its copy function only inside the disposable checkout.

## Checks during regeneration

Regeneration needs this project, turri, Git, Node and npm. To try it elsewhere, copy `base/`, `test_scripts/`, `resources/`, `template/`, `tests/`, the modules and `config.turri.yaml` into a fresh folder. Leave `build-into:` unset and remove the `capture-from:` setting if the original codebase is absent. Run `turri regenerate system.plain` there. The separate whole-checkout verification above still needs the three repositories.

The harness chooses the build (`$1`) and conformance suite (`$2`). Each Bash file runs on its own, directly in the supplied build. In place, the first check installs npm dependencies in `code/node_modules` and subsequent runs reuse them until the manifests, platform or Node version change. In `copy` mode the harness supplies a disposable build. Only verification settings are prepared in scratch. No source tree or suite is copied by either script.

The unit script pins the reviewed verification inputs seeded from `base/` by SHA-256 (with CRLF normalised to LF). It reports a missing or changed input instead of running a substitute. After an intentional policy change, review the new files and update the corresponding fingerprints in the script. The Vitest discovery rules, partial setup and conformance runner are embedded in the scripts.

The agent shell can run installed tools by name: `prettier --write --config .prettierrc.json <files>` for source and unit tests, `prettier --write --no-config <files>` from `tests/` for conformance. The runner prints a unified diff and the command to apply it, without modifying the inputs.

The core's complexity checker rejects regressions without requiring allowances for absent libraries to be removed. Vitest uses the core configuration with a small setup until the sandbox is present. Conformance uses `node:test` with its own static rules. Exit 80 means the tests passed but static checks failed. Full API reports, architecture and package contracts belong to the whole-checkout step above.

The unit script also checks the SDK documentation available in a partial build. In `resources/interface/<library>.d.ts`, put `// SDK: Name, OtherName` below the `// src/<library>/<file>.ts` heading of each file that declares published names. List the names at their definitions, including undocumented ones. Copy their JSDoc and their members' JSDoc from the original TypeScript declaration output with comments enabled. Keep `func-id:` annotations separate. The script compares those entries with fresh in-memory declaration output, ignoring whitespace but checking wording, tags and documented status. An absent file can wait until the library has an index. The system and plain bundles are required when those libraries are present. The plain bundle also supplies the full structural interface check.

From the core root, `node plain/scripts/check-testing-scripts.mjs` exercises the entry points with misleading candidate tools. To check current output directly, run `plain/test_scripts/run_unittests_typescript.sh plain/plain_modules/system/code` and `plain/test_scripts/run_conformance_tests_typescript.sh plain/plain_modules/system/code plain/plain_modules/system/tests`.
