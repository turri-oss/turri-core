#!/usr/bin/env bash
# Unit tests and static checks for an existing TypeScript / Node.js codebase (`build-into:` in config.turri.yaml).
#
#   run_unittests_existing_typescript.sh <codebase_folder>
# Agent shell: prettier --write <files>, eslint <files> and tsc --noEmit.
#
# Runs directly in place in <codebase_folder> without copying the repository to /tmp:
# - reuses the codebase's existing ./node_modules and incremental TypeScript build caches (*.tsbuildinfo),
#   installing/syncing dependencies only when node_modules is missing or the manifest/lockfile is newer;
# - excludes turri's non-code folders inside the codebase (.turri/, the ***plain project folder, and any
#   conformance tests folder supplied by turri) from static checks and test discovery;
# - runs every static check the codebase has configured/installed and the unit tests, so one run reports both.
#
# Portable across macOS (bash 3.2), Linux, and Windows (Git Bash).
# Exit codes: 0 all pass; 1 bad usage / missing manifest; 2 folder problem; 69 missing toolchain;
# 80 unit tests passed and only static checks failed; any other non-zero code is the install or test runner's own.

STATIC_CHECKS_FAILED=80

echo "===== [1/6] Toolchain check ====="
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (node) is not installed (PATH=$PATH)."
  exit 69
fi
echo "node: $(command -v node) ($(node --version))"

echo "===== [2/6] Argument validation ====="
if [ -z "${1:-}" ]; then
  echo "Error: No codebase folder provided."
  echo "Usage: $0 <codebase_folder>"
  exit 1
fi
SOURCE_DIR="$(cd "$1" 2>/dev/null && pwd)" || {
  echo "Error: Codebase folder '$1' does not exist or cannot be entered."
  exit 2
}
echo "Codebase folder (in place): $SOURCE_DIR"

# The project may live outside the application. Only non-empty paths are inside this build.
PLAIN_REL="${TURRI_PROJECT_REL:-}"
CONFORMANCE_REL="${TURRI_CONFORMANCE_REL:-}"
echo "Excluded non-code folders: .turri${PLAIN_REL:+, $PLAIN_REL}${CONFORMANCE_REL:+, $CONFORMANCE_REL}"

echo "===== [3/6] Enter codebase folder ====="
if ! cd "$SOURCE_DIR" 2>/dev/null; then
  echo "Error: cannot enter '$SOURCE_DIR'."
  exit 2
fi
echo "Working directory: $(pwd)"
if [ ! -f "package.json" ]; then
  echo "Error: no package.json in $(pwd)."
  exit 1
fi

echo "===== [4/6] Ensure dependencies are up to date ====="
SECONDS=0
if [ -f "pnpm-lock.yaml" ]; then
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "Error: pnpm-lock.yaml is present, but pnpm is not installed."
    exit 69
  fi
  echo "pnpm: $(command -v pnpm) ($(pnpm --version))"
  STAMP="node_modules/.modules.yaml"
  if [ ! -d "node_modules" ] || [ ! -f "$STAMP" ] || [ "package.json" -nt "$STAMP" ] || [ "pnpm-lock.yaml" -nt "$STAMP" ]; then
    echo "+ pnpm install"
    pnpm install || exit $?
    touch "$STAMP" 2>/dev/null || true
  else
    echo "Dependencies in ./node_modules are up to date with package.json and pnpm-lock.yaml - skipping install."
  fi
elif [ -f "yarn.lock" ]; then
  if ! command -v yarn >/dev/null 2>&1; then
    echo "Error: yarn.lock is present, but yarn is not installed."
    exit 69
  fi
  echo "yarn: $(command -v yarn) ($(yarn --version))"
  STAMP="node_modules/.yarn-integrity"
  [ -f ".yarn/install-state.gz" ] && STAMP=".yarn/install-state.gz"
  if [ ! -d "node_modules" ] || [ ! -f "$STAMP" ] || [ "package.json" -nt "$STAMP" ] || [ "yarn.lock" -nt "$STAMP" ]; then
    echo "+ yarn install"
    yarn install || exit $?
    [ -d "node_modules" ] && touch "node_modules/.yarn-integrity" 2>/dev/null || true
  else
    echo "Dependencies in ./node_modules are up to date with package.json and yarn.lock - skipping install."
  fi
else
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: npm is not installed."
    exit 69
  fi
  echo "npm: $(command -v npm) ($(npm --version))"
  STAMP="node_modules/.package-lock.json"
  NEED_INSTALL=0
  if [ ! -d "node_modules" ] || [ ! -f "$STAMP" ] || [ "package.json" -nt "$STAMP" ]; then
    NEED_INSTALL=1
  elif [ -f "package-lock.json" ] && [ "package-lock.json" -nt "$STAMP" ]; then
    NEED_INSTALL=1
  fi
  if [ "$NEED_INSTALL" -eq 1 ]; then
    echo "+ npm install --no-audit --no-fund"
    npm install --no-audit --no-fund || exit $?
    touch "$STAMP" 2>/dev/null || true
  else
    LOCK_NOTE=""
    [ -f "package-lock.json" ] && LOCK_NOTE=" and package-lock.json"
    echo "Dependencies in ./node_modules are up to date with package.json${LOCK_NOTE} - skipping install."
  fi
fi
BIN="$SOURCE_DIR/node_modules/.bin"
echo "Dependency check completed in ${SECONDS}s (tools: $BIN)"

echo "===== [5/6] Static checks ====="
CHECKS=0

# Run each check tool present in the existing codebase's devDependencies (or required by implementation reqs),
# keeping turri's own folders (.turri, plain, conformance tests) out.
if [ -x "$BIN/prettier" ]; then
  PRETTIER_ARGS=(--list-different --ignore-unknown . "!.turri/**")
  [ -n "$PLAIN_REL" ] && PRETTIER_ARGS+=("!$PLAIN_REL/**")
  [ -n "$CONFORMANCE_REL" ] && PRETTIER_ARGS+=("!$CONFORMANCE_REL/**")
  echo "+ $BIN/prettier ${PRETTIER_ARGS[*]}"
  if ! DIFFERENT="$("$BIN/prettier" "${PRETTIER_ARGS[@]}")"; then
    CHECKS=1
    while IFS= read -r FILE; do
      [ -f "./$FILE" ] || continue
      "$BIN/prettier" --stdin-filepath "./$FILE" < "./$FILE" | diff -u "./$FILE" - || :
    done <<< "$DIFFERENT"
  fi
  [ -z "$DIFFERENT" ] || echo "$DIFFERENT"
fi

if [ -x "$BIN/eslint" ]; then
  ESLINT_ARGS=(--max-warnings 0 --ignore-pattern ".turri/**")
  [ -n "$PLAIN_REL" ] && ESLINT_ARGS+=(--ignore-pattern "$PLAIN_REL/**")
  [ -n "$CONFORMANCE_REL" ] && ESLINT_ARGS+=(--ignore-pattern "$CONFORMANCE_REL/**")
  ESLINT_ARGS+=(.)
  echo "+ $BIN/eslint ${ESLINT_ARGS[*]}"
  "$BIN/eslint" "${ESLINT_ARGS[@]}" || { echo "eslint: FAILED"; CHECKS=1; }
fi

if [ -x "$BIN/vue-tsc" ]; then
  echo "+ $BIN/vue-tsc --noEmit --pretty false"
  "$BIN/vue-tsc" --noEmit --pretty false || { echo "vue-tsc: FAILED"; CHECKS=1; }
elif [ -x "$BIN/tsc" ] && [ -f "tsconfig.json" ]; then
  if grep -q '"references"' tsconfig.json 2>/dev/null; then
    echo "+ $BIN/tsc --build --pretty false"
    "$BIN/tsc" --build --pretty false || { echo "tsc --build: FAILED"; CHECKS=1; }
  else
    echo "+ $BIN/tsc --noEmit --pretty false"
    "$BIN/tsc" --noEmit --pretty false || { echo "tsc --noEmit: FAILED"; CHECKS=1; }
  fi
fi
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [6/6] Unit tests ====="
# Adapt the pinned profile to include the application's setup, aliases and discovery paths.
# Do not let a config added to the build hide a failing test or accept an empty run.
if [ -x "$BIN/vitest" ]; then
  RUNNER_DIR="$(mktemp -d /tmp/turri-vitest.XXXXXX)" || exit 2
  trap 'rm -rf "$RUNNER_DIR"' EXIT
  cat > "$RUNNER_DIR/vitest.config.mjs" <<'EOF' || exit 2
export default { test: { allowOnly: false, passWithNoTests: false } };
EOF
  VITEST_ARGS=(run --exclude ".turri/**")
  [ -n "$PLAIN_REL" ] && VITEST_ARGS+=(--exclude "$PLAIN_REL/**")
  [ -n "$CONFORMANCE_REL" ] && VITEST_ARGS+=(--exclude "$CONFORMANCE_REL/**")
  VITEST_ARGS+=(--config "$RUNNER_DIR/vitest.config.mjs")
  echo "+ $BIN/vitest ${VITEST_ARGS[*]}"
  "$BIN/vitest" "${VITEST_ARGS[@]}"
  TESTS=$?
elif [ -x "$BIN/jest" ]; then
  JEST_ARGS=(--config '{}' --testPathIgnorePatterns "/node_modules/" "/\\.turri/")
  [ -n "$PLAIN_REL" ] && JEST_ARGS+=("/$PLAIN_REL/")
  [ -n "$CONFORMANCE_REL" ] && JEST_ARGS+=("/$CONFORMANCE_REL/")
  echo "+ $BIN/jest ${JEST_ARGS[*]}"
  "$BIN/jest" "${JEST_ARGS[@]}"
  TESTS=$?
else
  echo "No Vitest or Jest runner found. Configure the project's test runner explicitly in this script." >&2
  exit 1
fi

echo "===== Summary ====="
if [ "$TESTS" -ne 0 ]; then
  STATUS=$TESTS
elif [ "$CHECKS" -ne 0 ]; then
  STATUS=$STATIC_CHECKS_FAILED
else
  STATUS=0
fi
echo "static checks: $([ "$CHECKS" -eq 0 ] && echo passed || echo failed); unit tests: exit $TESTS; final exit: $STATUS (in place: $SOURCE_DIR)"
exit "$STATUS"
