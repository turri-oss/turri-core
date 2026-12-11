#!/usr/bin/env bash
# Conformance tests (Playwright + Chromium) for an existing TypeScript / Node.js codebase (`build-into:` in config.turri.yaml).
#
#   run_conformance_tests_existing_typescript.sh <codebase_folder> <conformance_tests_folder>
#
# Designed for an existing codebase built in place:
# - NEVER copies <codebase_folder> ($1) to /tmp and NEVER wipes/reinstalls its ./node_modules when up to date;
# - uses a small temporary scratch folder in /tmp ONLY for generated conformance configs, test-results output,
#   and any conformance-only packages missing from <codebase_folder>/node_modules, so zero untracked debris is
#   written into either <codebase_folder> or <conformance_tests_folder>;
# - prunes <conformance_tests_folder> ($2), .turri/, and the ***plain project folder when checking <codebase_folder>
#   for misplaced conformance tests, since $2 and plain/ live inside $1 in a `build-into:` project.
#
# Portable across macOS (bash 3.2), Linux, and Windows (Git Bash).
# Exit codes: 0 pass; 1 zero tests discovered or misplaced conformance tests in $1; 2 missing folder;
# 69 bad usage / missing toolchain / unrecoverable setup error; 80 suite passed and only static checks of the tests failed;
# any other non-zero code is the test runner's own.

UNRECOVERABLE_ERROR_EXIT_CODE=69
STATIC_CHECKS_FAILED=80

echo "===== [1/8] Toolchain check ====="
for TOOL in node npm; do
  if ! command -v "$TOOL" >/dev/null 2>&1; then
    echo "Error: $TOOL is not installed (PATH=$PATH)."
    exit $UNRECOVERABLE_ERROR_EXIT_CODE
  fi
done
echo "node: $(command -v node) ($(node --version))"
echo "npm:  $(command -v npm) ($(npm --version))"

echo "===== [2/8] Argument validation ====="
if [ -z "${1:-}" ] || [ -z "${2:-}" ]; then
  echo "Error: both a codebase folder and a conformance tests folder are required."
  echo "Usage: $0 <codebase_folder> <conformance_tests_folder>"
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
BUILD_FOLDER="$(cd "$1" 2>/dev/null && pwd)" || {
  echo "Error: codebase folder '$1' does not exist."
  exit 2
}
CONFORMANCE_TESTS_FOLDER="$(cd "$2" 2>/dev/null && pwd)" || {
  echo "Error: conformance tests folder '$2' does not exist."
  exit 2
}
echo "Codebase folder (in place): $BUILD_FOLDER"
echo "Conformance tests folder:   $CONFORMANCE_TESTS_FOLDER"

SCRIPT_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
if [ "$(basename "$SCRIPT_DIR")" = "test_scripts" ]; then
  PLAIN_PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
else
  PLAIN_PROJECT_DIR="$SCRIPT_DIR"
fi
if [ ! -f "$PLAIN_PROJECT_DIR/config.turri.yaml" ] && [ -d "$BUILD_FOLDER/plain" ]; then
  PLAIN_PROJECT_DIR="$BUILD_FOLDER/plain"
fi

echo "===== [3/8] Check for misplaced conformance tests in codebase ====="
# Prune $CONFORMANCE_TESTS_FOLDER ($2), $PLAIN_PROJECT_DIR, .turri, .git and dependency/build folders so
# an in-place codebase holding $2 and plain/ never trips on its own real conformance suite or plain specs.
CANDIDATE_FILES="$(mktemp "/tmp/turri_conformance_scan.XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
find "$BUILD_FOLDER" \
  \( -path "$CONFORMANCE_TESTS_FOLDER" -o -path "$PLAIN_PROJECT_DIR" \
     -o -name .git -o -name .turri -o -name .plaingit \
     -o -name node_modules -o -name .venv -o -name venv -o -name target -o -name dist -o -name build \) -prune \
  -o -type f ! -name ".turri*" -print > "$CANDIDATE_FILES" 2>/dev/null

MISPLACED_BY_LABEL=""
if [ -s "$CANDIDATE_FILES" ]; then
  MISPLACED_BY_LABEL="$(tr '\n' '\0' < "$CANDIDATE_FILES" | xargs -0 grep -lE "(conformance tests|(conformance|acceptance) scenario [a-z0-9-]+) of [^[:space:]:]+:[a-z0-9-]+" 2>/dev/null || true)"
fi
MISPLACED_BY_NAME="$(find "$BUILD_FOLDER" \
  \( -path "$CONFORMANCE_TESTS_FOLDER" -o -path "$PLAIN_PROJECT_DIR" \
     -o -name .git -o -name .turri -o -name .plaingit \
     -o -name node_modules -o -name .venv -o -name venv -o -name target -o -name dist -o -name build \) -prune \
  -o -type f ! -name ".turri*" \( -ipath "*conformance*" -o -ipath "*acceptance*" \) -iname "*test*" -print 2>/dev/null || true)"
rm -f "$CANDIDATE_FILES"

MISPLACED="$(printf "%s\n%s\n" "$MISPLACED_BY_LABEL" "$MISPLACED_BY_NAME" | sed '/^$/d' | sort -u)"
if [ -n "$MISPLACED" ]; then
  printf "Error: conformance tests found in the codebase folder %s - they belong in the conformance tests folder %s:\n%s\n" \
    "$BUILD_FOLDER" "$CONFORMANCE_TESTS_FOLDER" "$MISPLACED" >&2
  exit 1
fi
echo "None found outside $CONFORMANCE_TESTS_FOLDER."

echo "===== [4/8] Scratch folder for conformance runner configs & artifacts ====="
SCRATCH_DIR="$(mktemp -d "/tmp/node_conformance_$(basename "$BUILD_FOLDER").XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
trap 'chmod -R u+w "$SCRATCH_DIR" 2>/dev/null; rm -rf "$SCRATCH_DIR"' EXIT
echo "Scratch folder (configs & outputs only; codebase stays in place): $SCRATCH_DIR"

echo "===== [5/8] Ensure codebase dependencies & conformance tools ====="
SECONDS=0
if [ ! -f "$BUILD_FOLDER/package.json" ]; then
  echo "Error: no package.json in $BUILD_FOLDER."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
STAMP="$BUILD_FOLDER/node_modules/.package-lock.json"
NEED_INSTALL=0
if [ ! -d "$BUILD_FOLDER/node_modules" ] || [ ! -f "$STAMP" ] || [ "$BUILD_FOLDER/package.json" -nt "$STAMP" ]; then
  NEED_INSTALL=1
elif [ -f "$BUILD_FOLDER/package-lock.json" ] && [ "$BUILD_FOLDER/package-lock.json" -nt "$STAMP" ]; then
  NEED_INSTALL=1
fi
if [ "$NEED_INSTALL" -eq 1 ]; then
  echo "+ (cd $BUILD_FOLDER && npm install --no-audit --no-fund)"
  (cd "$BUILD_FOLDER" && npm install --no-audit --no-fund) || exit $?
  touch "$STAMP" 2>/dev/null || true
else
  echo "Codebase ./node_modules is already up to date - reusing in place."
fi

# Install only the conformance-runner packages that the codebase itself does not carry, into $SCRATCH_DIR
# so $BUILD_FOLDER/node_modules and package.json are never mutated.
EXTRA=""
for PKG in @playwright/test @types/node typescript typescript-eslint eslint prettier; do
  [ -d "$BUILD_FOLDER/node_modules/$PKG" ] || EXTRA="$EXTRA $PKG"
done
if [ -n "$EXTRA" ]; then
  echo '{"private":true}' > "$SCRATCH_DIR/package.json"
  echo "+ (cd $SCRATCH_DIR && npm install --no-save --no-audit --no-fund$EXTRA)"
  # shellcheck disable=SC2086
  (cd "$SCRATCH_DIR" && npm install --no-save --no-audit --no-fund $EXTRA) || exit $?
fi

tool_bin() {
  if [ -x "$BUILD_FOLDER/node_modules/.bin/$1" ]; then
    echo "$BUILD_FOLDER/node_modules/.bin/$1"
  else
    echo "$SCRATCH_DIR/node_modules/.bin/$1"
  fi
}

PLAYWRIGHT_BIN="$(tool_bin playwright)"
PRETTIER_BIN="$(tool_bin prettier)"
ESLINT_BIN="$(tool_bin eslint)"
TSC_BIN="$(tool_bin tsc)"

echo "+ $PLAYWRIGHT_BIN install chromium"
"$PLAYWRIGHT_BIN" install chromium || exit $UNRECOVERABLE_ERROR_EXIT_CODE

# Native paths for Node.js (handles Windows Git Bash `/tmp/...` vs `C:\...` and `;` vs `:`).
NATIVE_BUILD="$(node -p 'require("path").resolve(process.argv[1])' "$BUILD_FOLDER")"
NATIVE_TESTS="$(node -p 'require("path").resolve(process.argv[1])' "$CONFORMANCE_TESTS_FOLDER")"
NATIVE_SCRATCH="$(node -p 'require("path").resolve(process.argv[1])' "$SCRATCH_DIR")"
NODE_SEP="$(node -p 'require("path").delimiter')"
if [ -d "$SCRATCH_DIR/node_modules" ]; then
  export NODE_PATH="${NATIVE_SCRATCH}/node_modules${NODE_SEP}${NATIVE_BUILD}/node_modules"
else
  export NODE_PATH="${NATIVE_BUILD}/node_modules"
fi
echo "Requirements setup completed in ${SECONDS} seconds (NODE_PATH=$NODE_PATH)"

echo "===== [6/8] Static checks of the conformance tests ====="
cd "$SCRATCH_DIR" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
ln -s "$CONFORMANCE_TESTS_FOLDER" "$SCRATCH_DIR/conformance"

cat > "$SCRATCH_DIR/conformance.eslint.config.mjs" <<'EOF'
import tseslint from 'typescript-eslint';
export default tseslint.config({ files: ['conformance/**/*.ts'], extends: [...tseslint.configs.recommended] });
EOF

node -e '
const fs = require("fs");
const [scratch, build] = process.argv.slice(1);
const typeRoots = [build + "/node_modules/@types"];
if (fs.existsSync(scratch + "/node_modules/@types")) typeRoots.unshift(scratch + "/node_modules/@types");
fs.writeFileSync(scratch + "/tsconfig.conformance.json", JSON.stringify({
  compilerOptions: {
    strict: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    target: "ES2022",
    lib: ["ES2022", "DOM"],
    module: "ESNext",
    moduleResolution: "Bundler",
    skipLibCheck: true,
    preserveSymlinks: true,
    typeRoots,
    types: ["node"]
  },
  include: ["conformance/**/*.ts"]
}, null, 2));
' "$NATIVE_SCRATCH" "$NATIVE_BUILD"

CHECKS=0
echo "+ $PRETTIER_BIN --check --no-config --ignore-path /dev/null $CONFORMANCE_TESTS_FOLDER"
"$PRETTIER_BIN" --check --no-config --ignore-path /dev/null "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ $ESLINT_BIN --no-config-lookup -c $SCRATCH_DIR/conformance.eslint.config.mjs --max-warnings 0 conformance/"
"$ESLINT_BIN" --no-config-lookup -c "$SCRATCH_DIR/conformance.eslint.config.mjs" --max-warnings 0 conformance/ || CHECKS=1
echo "+ $TSC_BIN -p $SCRATCH_DIR/tsconfig.conformance.json --pretty false"
"$TSC_BIN" -p "$SCRATCH_DIR/tsconfig.conformance.json" --pretty false || CHECKS=1
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [7/8] Run the conformance suite ====="
PORT="$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close();});')"
export PORT
echo "Serving $BUILD_FOLDER on port $PORT"

node -e '
const fs = require("fs");
const [scratch, build, tests, port] = process.argv.slice(1);
const config = `import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: ${JSON.stringify(tests)},
  testMatch: "**/*.@(spec|test).ts",
  outputDir: ${JSON.stringify(scratch + "/test-results")},
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:${port}", trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 } } }],
  webServer: {
    command: "npm run build && npm run preview -- --port ${port} --strictPort",
    cwd: ${JSON.stringify(build)},
    url: "http://localhost:${port}",
    reuseExistingServer: false,
    timeout: 180000,
  },
});\n`;
fs.writeFileSync(scratch + "/playwright.conformance.config.mjs", config);
' "$NATIVE_SCRATCH" "$NATIVE_BUILD" "$NATIVE_TESTS" "$PORT"

echo "+ $PLAYWRIGHT_BIN test -c $SCRATCH_DIR/playwright.conformance.config.mjs"
OUTPUT="$("$PLAYWRIGHT_BIN" test -c "$SCRATCH_DIR/playwright.conformance.config.mjs" 2>&1)"
EXIT_CODE=$?
echo "$OUTPUT"

if echo "$OUTPUT" | grep -qE "No tests found|Total: 0 tests"; then
  echo "Error: no conformance tests discovered in $CONFORMANCE_TESTS_FOLDER."
  exit 1
fi

echo "===== [8/8] Summary ====="
if [ "$EXIT_CODE" -ne 0 ]; then
  STATUS=$EXIT_CODE
elif [ "$CHECKS" -ne 0 ]; then
  echo "The conformance tests pass, and their static checks do not."
  STATUS=$STATIC_CHECKS_FAILED
else
  STATUS=0
fi
echo "exit: $STATUS; codebase (in place): $BUILD_FOLDER; conformance tests: $CONFORMANCE_TESTS_FOLDER; scratch: $SCRATCH_DIR"
exit "$STATUS"
