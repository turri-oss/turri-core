---
name: implement-conformance-testing-script
description: >-
  Write or adapt the Bash script that checks and runs the whole conformance
  suite against the build supplied by turri, for any language or framework.
  Optionally provide a PowerShell equivalent on request.
allowed-tools: [read, write, edit, bash, ls, grep, find]
metadata:
  background: true
  model: coding
---

# Implement a conformance testing script

**turri chooses where to test. The script chooses how.** turri runs
`bash run_conformance_tests_<lang>.sh <build> <tests>`. Run against `$1` and discover the entire suite from `$2`
alone, including inherited tests. `testing-scripts-run-on: copy` means turri already copied the inputs. `in-place`
means they are the real folders. The same script works for both, with or without `build-into:`. Never stage another
build, merge the suite into the application or delete either supplied folder.

## Choose the commands

Read the module's stack, `***test reqs***`, imported templates, project and module configuration and the build's
manifest and lockfile. Look at the existing application or `base-folder:` for the runtime environment, entry points,
original verification profiles and dependencies. A standalone capture must work without the original checkout.
This skill runs in the background: decide what is open, explain your choices and report missing prerequisites.

Adapt the closest reference: [TypeScript and Playwright](assets/run_conformance_tests_existing_typescript.sh),
[Python with pytest](assets/run_conformance_tests_existing_python.sh), [Python with unittest](assets/run_conformance_tests_python.sh)
or [Java with Maven](assets/run_conformance_tests_java.sh). For Node's native runner use
[the suite runner](assets/node-test-suite.mjs) as a sibling helper. Run it from the build
with the absolute suite path. It uses runner events because Node can count a file with no registered tests as a pass.

## Run against the supplied build

1. Check machine tools and versions. Require both arguments. Resolve **both** folders before changing directory:

   ```bash
   BUILD="$(cd "$1" && pwd)" || exit 69
   SUITE="$(cd "$2" && pwd)" || exit 69
   cd "$BUILD" || exit 69
   ```

2. Reuse the build's installed dependencies and incremental outputs. Sync missing or stale dependencies locally in
   `$1` using the manifest and lockfile. Keep stamps under ignored dependency directories. Propagate an install
   failure immediately. When an existing `prepare-environment-script:` is configured, turri already ran it on this
   same build; use what it prepared. Do not create another preparation step.
3. Check the conformance tests **only**, with the build in reach as it will be when they run. The unit script owns
   application checks. Pin the checks and profiles independently of the suite and build. Use captured tooling where
   appropriate. Keep `$2` read-only: put runner configuration, test reports, bytecode and caches outside it. Do not
   edit application inputs or lockfiles. Run every required check; show each finding and remember failures.
4. Run only the tests in `$2`, once, even after static findings. Refer to application files from the build directory,
   test resources from the tests' own location. Select the suite explicitly; do not depend on the test runner's
   default discovery from `$1`. For a service, start it from `$1`, wait for readiness and stop only what this run
   started on exit. Never let an existing server answer for this build.
5. Require evidence of executed tests. Fail an empty suite, an entirely skipped suite or a silently ignored test
   file. Use the runner's structured results or reliable counts: `Ran 0 tests` for unittest, pytest's no-tests
   exit, `-DfailIfNoTests=true` for Maven, etc. Show commands, paths, versions, whole failure output, counts and
   final status. Preserve failures across pipes. Exit `69` for missing machine tools or an unrecoverable invocation
   error, `1` for no tests, the runner's non-zero status for failed tests, `80` when only static checks failed,
   otherwise `0`.

### Placement

turri checks new misplaced tests against its pre-pulse inventory. In an existing application, do not scan the
repository for pre-existing examples or labels. For a clean module, if checking for misplaced scenarios, exclude
the suite itself, `.turri`, `.git`, dependency and output folders and non-empty `TURRI_PROJECT_REL` and
`TURRI_CONFORMANCE_REL` paths. Never move or remove a test to resolve a collision.

### Static checks of the tests

Show the formatter, lint and type-check commands in the header, relative to the conformance agent's suite folder.
Use tools on the host's `PATH` by name. Show a unified formatting diff without writing to either input. Prefer
`file:line:column` diagnostics. Use the tools appropriate to this project's stack:

- Python: reuse the build venv and its interpreter. `ruff format --diff --no-cache --isolated`, `ruff check --no-cache
  --isolated --no-fix` and mypy with a script-owned tests profile (`disallow_untyped_defs`, `follow_imports = silent`).
  Set `PYTHONDONTWRITEBYTECODE=1`, disable pytest's cache provider. Run pytest or unittest discovery explicitly on `$2`.
- TypeScript: use local dependencies; resolve test imports against `$1` without copying tests. Use Prettier diff,
  ESLint `--max-warnings 0` with a pinned profile and `tsc --noEmit` with strict settings including only the suite.
  JavaScript needs no type checker unless required. Scratch ESM configurations do not resolve imports via `NODE_PATH`:
  resolve packages explicitly. For browser tests, pin discovery to the suite and direct results to scratch.
- Java: install the build locally, run the suite's Maven project with the same repository. Pin compiler warnings and
  direct suite build outputs outside `$2`. Use the formatter the test requirements specify.
- Go: `gofmt -d` (any diff fails), `go vet` and `go test` against the suite module with the build in reach.
- Rust: `cargo fmt --check`, `cargo clippy -- -D warnings` and `cargo test` against the suite manifest with a separate
  target directory. Dart or Flutter: formatter in check mode, analyser and tests pointed at the suite.

## Bash specifics

- Use `#!/usr/bin/env bash`, LF endings and Bash 3.2 on macOS, Linux and Git Bash. Quote all paths including spaces.
  Accept relative arguments and `C:/Users/...`. Avoid `mapfile`, associative arrays, `${var,,}`, GNU-only flags,
  `realpath`, `jq`, `date +%N`, `timeout` and macOS-only JDK discovery. Use `SECONDS` for timing.
- Simple scripts can stand alone. Put larger verification logic in project-owned helpers beside the script,
  in the language that fits. Only the Bash entry point travels in copy mode. Resolve helpers with
  `here="${TURRI_TEST_SCRIPT_DIR:-$(cd "$(dirname "$0")" && pwd)}"` before changing directory. Use `exec`
  with the supplied arguments, preserving the check's exit status. Never take the runner from generated code.
  Use relative paths or a
  native runtime to resolve paths in generated configs: Git Bash's `/tmp` is not a native Windows path. Venv tools
  are in `bin` or `Scripts`. Verify the interpreter works; a Windows Store placeholder may appear on `PATH`.
- Scratch is for verification settings and outputs only. Use a unique `mktemp -d` with an `EXIT` trap removing only
  that directory. A manual `.ps1` equivalent is optional on request; keep the same behaviour and exit statuses.

## Verify and deliver

Use a disposable fixture with spaces in the paths. Check a passing suite ignores a failing unit test in `$1`.
Verify a failing scenario fails, a formatting error alone returns `80` with a diff, and empty, unregistered and
entirely skipped suites fail. Apply the suggested formatting command and rerun. Confirm the suite is unchanged by
the runner, the build directory is the one supplied and a second run reuses dependencies. Report commands and
results or the exact blocker.

Save `test_scripts/run_conformance_tests_<lang>.sh` and `chmod +x` it. Never link it from ***plain. turri uses
`conformance-tests-script:` relative to the project root, else a unique script in the root or `test_scripts/`.
On multiple stacks set that key in `config.turri.<module>.yaml` for the base of each chain. Keep existing settings
and comments. Adopt legacy `config.yaml` and corresponding module files under their `config.turri` names before
writing settings. Never write the legacy files.
