#!/usr/bin/env bash
# Conformance tests (Playwright + Chromium) for an existing TypeScript / Node.js codebase (`build-into:` in config.turri.yaml).
#
#   run_conformance_tests_existing_typescript.sh <codebase_folder> <conformance_tests_folder>
#
# Designed for an existing codebase built in place:
# - NEVER copies <codebase_folder> ($1) to /tmp and NEVER wipes/reinstalls its ./node_modules when up to date;
# - uses a temporary scratch folder only for verification settings and test output;
# - discovers only tests from $2, leaving the application's existing tests alone.
#
# Portable across macOS (bash 3.2), Linux, and Windows (Git Bash).
# Exit codes: 0 pass; 1 zero tests discovered; 2 missing folder;
# 69 bad usage / missing toolchain / unrecoverable setup error; 80 suite passed and only static checks of the tests failed;
# any other non-zero code is the test runner's own.

UNRECOVERABLE_ERROR_EXIT_CODE=69
STATIC_CHECKS_FAILED=80

echo "===== [1/7] Toolchain check ====="
for TOOL in node npm; do
  if ! command -v "$TOOL" >/dev/null 2>&1; then
    echo "Error: $TOOL is not installed (PATH=$PATH)."
    exit $UNRECOVERABLE_ERROR_EXIT_CODE
  fi
done
echo "node: $(command -v node) ($(node --version))"
echo "npm:  $(command -v npm) ($(npm --version))"

echo "===== [2/7] Argument validation ====="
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

# The harness checks placement against the application's pre-pulse inventory. Run only $2.
echo "===== [3/7] Scratch folder for conformance runner configs & artifacts ====="
SCRATCH_DIR="$(mktemp -d "/tmp/node_conformance_$(basename "$BUILD_FOLDER").XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
trap 'chmod -R u+w "$SCRATCH_DIR" 2>/dev/null; rm -rf "$SCRATCH_DIR"' EXIT
echo "Scratch folder (configs & outputs only; codebase stays in place): $SCRATCH_DIR"

echo "===== [4/7] Ensure codebase dependencies & conformance tools ====="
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

# Use the same local install as the application without changing its manifest or lockfile.
cd "$BUILD_FOLDER" || exit 2
EXTRA=""
for PKG in @playwright/test @types/node typescript typescript-eslint eslint prettier; do
  [ -d "$BUILD_FOLDER/node_modules/$PKG" ] || EXTRA="$EXTRA $PKG"
done
if [ -n "$EXTRA" ]; then
  echo "+ npm install --no-save --no-audit --no-fund$EXTRA"
  # shellcheck disable=SC2086
  npm install --no-save --no-audit --no-fund $EXTRA || exit $?
fi
PLAYWRIGHT_BIN="$BUILD_FOLDER/node_modules/.bin/playwright"
PRETTIER_BIN="$BUILD_FOLDER/node_modules/.bin/prettier"
ESLINT_BIN="$BUILD_FOLDER/node_modules/.bin/eslint"
TSC_BIN="$BUILD_FOLDER/node_modules/.bin/tsc"

echo "+ $PLAYWRIGHT_BIN install chromium"
"$PLAYWRIGHT_BIN" install chromium || exit $UNRECOVERABLE_ERROR_EXIT_CODE

# Native paths for Node.js (handles Windows Git Bash `/tmp/...` vs `C:\...` and `;` vs `:`).
NATIVE_BUILD="$(node -p 'require("path").resolve(process.argv[1])' "$BUILD_FOLDER")"
NATIVE_TESTS="$(node -p 'require("path").resolve(process.argv[1])' "$CONFORMANCE_TESTS_FOLDER")"
NATIVE_SCRATCH="$(node -p 'require("path").resolve(process.argv[1])' "$SCRATCH_DIR")"
export NODE_PATH="${NATIVE_BUILD}/node_modules"
echo "Requirements setup completed in ${SECONDS} seconds (NODE_PATH=$NODE_PATH)"

echo "===== [5/7] Static checks of the conformance tests ====="

cat > "$SCRATCH_DIR/conformance.eslint.config.mjs" <<'EOF'
import { createRequire } from 'node:module';
const tseslint = createRequire(import.meta.url)('typescript-eslint');
export default tseslint.config({ files: ['**/*.ts'], extends: [...tseslint.configs.recommended] });
EOF

node -e '
const fs = require("fs");
const [scratch, build, tests] = process.argv.slice(1);
const typeRoots = [build + "/node_modules/@types"];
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
    paths: { "*": [build + "/node_modules/*"] },
    typeRoots,
    types: ["node"]
  },
  include: [tests + "/**/*.ts"]
}, null, 2));
' "$NATIVE_SCRATCH" "$NATIVE_BUILD" "$NATIVE_TESTS" || exit 69

CHECKS=0
echo "+ $PRETTIER_BIN --list-different --no-config --ignore-path /dev/null $CONFORMANCE_TESTS_FOLDER"
if ! DIFFERENT="$(cd "$CONFORMANCE_TESTS_FOLDER" && "$PRETTIER_BIN" --list-different --no-config --ignore-path /dev/null .)"; then
  CHECKS=1
  (
    cd "$CONFORMANCE_TESTS_FOLDER" || exit 2
    while IFS= read -r FILE; do
      [ -f "./$FILE" ] || continue
      "$PRETTIER_BIN" --no-config --ignore-path /dev/null --stdin-filepath "./$FILE" < "./$FILE" | diff -u "./$FILE" - || :
    done <<< "$DIFFERENT"
  )
fi
[ -z "$DIFFERENT" ] || echo "$DIFFERENT"
echo "+ $ESLINT_BIN --no-config-lookup -c $SCRATCH_DIR/conformance.eslint.config.mjs --max-warnings 0 $CONFORMANCE_TESTS_FOLDER"
(cd "$CONFORMANCE_TESTS_FOLDER" && "$ESLINT_BIN" --no-config-lookup -c "$SCRATCH_DIR/conformance.eslint.config.mjs" --max-warnings 0 .) || CHECKS=1
echo "+ $TSC_BIN -p $SCRATCH_DIR/tsconfig.conformance.json --pretty false"
"$TSC_BIN" -p "$SCRATCH_DIR/tsconfig.conformance.json" --pretty false || CHECKS=1
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [6/7] Run the conformance suite ====="
PORT="$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close();});')"
export PORT
echo "Serving $BUILD_FOLDER on port $PORT"

node -e '
const fs = require("fs");
const [scratch, build, tests, port] = process.argv.slice(1);
const config = `import { createRequire } from "node:module";
const { defineConfig, devices } = createRequire(import.meta.url)("@playwright/test");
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

echo "===== [7/7] Summary ====="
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
