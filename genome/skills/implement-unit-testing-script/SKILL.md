---
name: implement-unit-testing-script
description: >-
  Write or adapt a project's Bash unit testing script for any stack. Check the
  code's formatting, lint and types and run its unit tests in the build folder
  supplied by turri. Optionally provide a PowerShell equivalent on request.
allowed-tools: [read, write, edit, bash, ls, grep, find]
metadata:
  background: true
  model: coding
---

# Implement a unit testing script

**turri chooses where to test. The script chooses how.** turri runs `bash run_unittests_<lang>.sh <build>`.
Work directly in `$1`. With `testing-scripts-run-on: in-place` this is the actual codebase. With `copy` the harness
has already made a disposable copy and will remove it. The same script works for both, whether the build is in
`plain_modules/` or an existing `build-into:` application. Never stage a second build or clean up the supplied folder.

## Choose the commands

Read the module's stack, `***implementation reqs***`, imported templates and project configuration, including any
`config.turri.<module>.yaml`. Inspect the manifest, lockfile, runner, setup, formatter and lint configuration in the
existing application or `base-folder:`. A captured project must be able to regenerate without its original checkout.
For a new project choose the tools its stack calls for. This skill runs in the background: decide what is open,
record your choices and report any missing prerequisite rather than waiting for an answer.

Read the closest reference and adapt it to the project's requirements:

- [TypeScript](assets/run_unittests_existing_typescript.sh) - direct runner, explicit profile and exclusions.
- [Python with uv](assets/run_unittests_python.sh) or [an existing Python application](assets/run_unittests_existing_python.sh).
- [Java with Maven](assets/run_unittests_java.sh).

The build provides the application, its dependencies and unit tests. The script owns the checks. Preserve the
application's compiler settings, aliases, fixtures, setup, existing tests and quality rules. Use original profiles,
custom checkers and baselines from the project's base folder when available. Pin discovery, thresholds and failure
flags independently of the agent's changes. Trace manifest commands to the real tools they invoke. Supply any
verification-only settings a partial build needs; fail clearly if a required check cannot run. Give the coding agent
the individual formatter, lint and type-check commands in the header, using tools on `PATH` by name.

## Run in the supplied folder

1. Check required runtimes and their versions. Missing machine toolchain: print what is missing and exit `69`.
   Require `$1` (usage error `1`), resolve it before changing directory and enter it (folder error `2`):

   ```bash
   BUILD="$(cd "$1" && pwd)" || exit 2
   cd "$BUILD" || exit 2
   ```

2. Reuse installed dependencies and incremental outputs. Install or sync **in the build** only when missing or
   out of date. Match the package manager to the lockfile. Use project-local dependencies and the toolchain's
   normal caches, never global installs. Keep stamps in ignored dependency folders. Do not edit source files,
   lockfiles, tests or application settings. Propagate an install failure immediately.
3. Run all required static checks in check mode, even after one fails. Exclude `.turri/` and the non-empty
   `TURRI_PROJECT_REL` and `TURRI_CONFORMANCE_REL` paths from **every** discovery step, including lint, type checks
   and unit tests. These are slash-separated paths relative to the build. Do not guess names or blanket-exclude
   similarly named directories. Inspect checks that walk the repository themselves. Report a collision that cannot
   be isolated without weakening them. Use scoped arguments or temporary profiles instead of editing the application.
4. Run the entire unit suite once, non-interactively, even if static checks failed. Use the actual runner and
   explicit test selection. Show the commands, resolved paths, versions, diagnostics, test counts and final result.
   Never swallow a failure in a pipe. Failed tests keep their non-zero status; successful tests with failed static
   checks exit `80`; only a completely successful run exits `0`.

### Stack guidance

Use what the existing codebase and requirements call for. A missing application dependency belongs in its manifest.
A tool needed only for verification belongs to the script. Make formatting actionable: print a unified diff without
changing the files, and show the command that applies it. For other findings prefer `file:line:column` diagnostics.

| Stack | Dependencies | Checks and tests |
| --- | --- | --- |
| Python | Reuse `.venv`; `uv sync --frozen` with a lock, or the project's equivalent. Use its interpreter. | `ruff format --diff`, `ruff check --no-fix`, `mypy`, `pytest` as configured |
| TypeScript / JavaScript | Reuse `node_modules`; `npm ci` for a fresh locked install, sync stale dependencies without wiping a current install. | Prettier diff, ESLint `--max-warnings 0`, `tsc --noEmit` or `vue-tsc` for TypeScript; Vitest `run` or Jest |
| Java | Maven or Gradle wrapper and incremental outputs | Compile with configured warnings, formatter if required; run unit tests |
| Go | Reuse module cache, `go mod download` when needed | `gofmt -d` (any diff fails), `go vet`, `go test ./...` |
| Rust | Cargo's cache, locked dependencies | `cargo fmt --all --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` |
| Dart / Flutter | Reuse local packages and build caches | `dart format --output=none --set-exit-if-changed`, analyse, test |

## Bash specifics

- Use `#!/usr/bin/env bash`, LF endings and Bash 3.2 on macOS, Linux and Git Bash. Quote all paths. Support both
  relative and absolute arguments, including `C:/Users/Ana Lee/...`. No GNU-only flags, `realpath`, `jq`, `mapfile`,
  associative arrays, `${var,,}`, `date +%N` or platform-specific JDK lookup. Use `SECONDS` for timing.
- Simple scripts can stand alone. Put larger verification logic in project-owned helpers beside the script,
  in the language that fits. Only the Bash entry point travels in copy mode. Resolve helpers with
  `here="${TURRI_TEST_SCRIPT_DIR:-$(cd "$(dirname "$0")" && pwd)}"` before changing directory. Use `exec`
  with the supplied arguments, preserving the check's exit status. Never take the runner from generated code.
  For a native tool reading paths from a generated file, use relative paths or have
  the native runtime resolve them. Git Bash's `/tmp` is not a native Windows path. Python venv tools live in `bin`
  or `Scripts`; verify the interpreter runs, since a Windows Store placeholder can be on `PATH`.
- For temporary configs or reports only, use a unique `mktemp -d` and an `EXIT` trap removing only that scratch
  directory. Never remove the build or its dependencies. Logs go to stdout and stderr, not into the application.
- turri runs Bash. Only on request add an equivalent `.ps1` for manual use, with `Push-Location`, `try`/`finally`,
  `Pop-Location` and the same exit statuses.

## Verify and deliver

Run a minimal disposable example with spaces in its paths. Check a pass, a failing test beside a passing one,
and a formatting failure alone (`80` with diff). Apply the suggested command and check again. Confirm a second
run reuses dependencies, the tests see the supplied directory, and a failing conformance test inside a host is
excluded. Report the commands and outcomes or the exact blocker.

Save `test_scripts/run_unittests_<lang>.sh`, `chmod +x` it. Do not link it from ***plain. turri uses `unittests-script:`
relative to the project root, else a unique script in the root or `test_scripts/`. On multiple stacks specify the
key in the relevant `config.turri.<module>.yaml` at the base of each chain. Keep a project's existing settings and
comments. If only legacy `config.yaml` exists, adopt `config.turri.yaml` and corresponding module files before
writing settings. Never write the legacy files.
