#!/usr/bin/env bash
# Conformance tests (pytest) for an existing Python codebase (`build-into:` in config.turri.yaml).
#
#   run_conformance_tests_existing_python.sh <codebase_folder> <conformance_tests_folder>
#
# Designed for an existing codebase built in place:
# - NEVER copies <codebase_folder> ($1) to /tmp and reuses its existing .venv (or venv) in place;
# - uses a small temporary scratch folder in /tmp ONLY for pinned conformance static-check configs,
#   mypy/pytest caches, and (only when the codebase's venv lacks pytest/ruff/mypy) a lightweight overlay
#   venv linked to the codebase's site-packages via a .pth file so the codebase's venv is never mutated;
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
PYTHON=""
for CANDIDATE in python3 python; do
  if command -v "$CANDIDATE" >/dev/null 2>&1 && "$CANDIDATE" -c "import sys; assert sys.version_info >= (3, 8)" >/dev/null 2>&1; then
    PYTHON="$(command -v "$CANDIDATE")"
    break
  fi
done
if [ -z "$PYTHON" ] && ! command -v uv >/dev/null 2>&1; then
  echo "Error: Python 3 (and uv) not found on PATH ($PATH)."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
[ -n "$PYTHON" ] && echo "Python: $PYTHON ($("$PYTHON" --version 2>&1))"
command -v uv >/dev/null 2>&1 && echo "uv: $(command -v uv) ($(uv --version))"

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

echo "===== [4/8] Scratch folder for conformance runner configs & caches ====="
SCRATCH_DIR="$(mktemp -d "/tmp/python_conformance_$(basename "$BUILD_FOLDER").XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
trap 'chmod -R u+w "$SCRATCH_DIR" 2>/dev/null; rm -rf "$SCRATCH_DIR"' EXIT
echo "Scratch folder (configs & caches only; codebase stays in place): $SCRATCH_DIR"

echo "===== [5/8] Ensure codebase venv & conformance tools ====="
SECONDS=0
unset PYTHONPATH PYTHONHOME
export PYTHONDONTWRITEBYTECODE=1

VENV_DIR="$BUILD_FOLDER/.venv"
if [ ! -d "$VENV_DIR" ] && [ -d "$BUILD_FOLDER/venv" ]; then
  VENV_DIR="$BUILD_FOLDER/venv"
fi

if [ -f "$BUILD_FOLDER/uv.lock" ] && command -v uv >/dev/null 2>&1; then
  echo "+ (cd $BUILD_FOLDER && UV_PROJECT_ENVIRONMENT=$VENV_DIR UV_PYTHON_DOWNLOADS=never uv sync)"
  (cd "$BUILD_FOLDER" && UV_PROJECT_ENVIRONMENT="$VENV_DIR" UV_PYTHON_DOWNLOADS=never uv sync) || exit $?
else
  if [ ! -d "$VENV_DIR" ]; then
    [ -z "$PYTHON" ] && { echo "Error: no existing venv and no python3/python on PATH."; exit $UNRECOVERABLE_ERROR_EXIT_CODE; }
    echo "+ $PYTHON -m venv $VENV_DIR"
    "$PYTHON" -m venv "$VENV_DIR" || exit $?
  fi
  if [ -d "$VENV_DIR/Scripts" ]; then BASE_BIN="$VENV_DIR/Scripts"; else BASE_BIN="$VENV_DIR/bin"; fi
  STAMP="$VENV_DIR/.turri-deps-stamp"
  NEED_INSTALL=0
  [ ! -f "$STAMP" ] && NEED_INSTALL=1
  for MANIFEST in pyproject.toml setup.cfg setup.py requirements.txt; do
    if [ -f "$BUILD_FOLDER/$MANIFEST" ] && [ "$BUILD_FOLDER/$MANIFEST" -nt "$STAMP" ]; then
      NEED_INSTALL=1
    fi
  done
  if [ "$NEED_INSTALL" -eq 1 ]; then
    (
      cd "$BUILD_FOLDER" || exit 2
      if [ -f "pyproject.toml" ] || [ -f "setup.cfg" ] || [ -f "setup.py" ]; then
        "$BASE_BIN/python" -m pip install -e ".[dev]" || "$BASE_BIN/python" -m pip install -e . || exit $?
      fi
      if [ -f "requirements.txt" ]; then
        "$BASE_BIN/python" -m pip install -r requirements.txt || exit $?
      fi
    ) || exit $?
    touch "$STAMP" 2>/dev/null || true
  else
    echo "Codebase venv $VENV_DIR is already up to date - reusing in place."
  fi
fi

if [ -d "$VENV_DIR/Scripts" ]; then VENV_BIN="$VENV_DIR/Scripts"; else VENV_BIN="$VENV_DIR/bin"; fi

# If the codebase's venv lacks pytest, ruff or mypy, build a lightweight overlay venv in $SCRATCH_DIR linked
# to the codebase's site-packages so we never mutate the codebase's own venv.
MISSING_TOOLS=""
for TOOL in pytest ruff mypy; do
  [ -x "$VENV_BIN/$TOOL" ] || MISSING_TOOLS="$MISSING_TOOLS $TOOL"
done
if [ -n "$MISSING_TOOLS" ]; then
  echo "Installing conformance-only tools ($MISSING_TOOLS) into scratch overlay venv..."
  "$VENV_BIN/python" -m venv "$SCRATCH_DIR/.venv" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
  if [ -d "$SCRATCH_DIR/.venv/Scripts" ]; then OVERLAY_BIN="$SCRATCH_DIR/.venv/Scripts"; else OVERLAY_BIN="$SCRATCH_DIR/.venv/bin"; fi
  BASE_SITE="$("$VENV_BIN/python" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
  OVERLAY_SITE="$("$OVERLAY_BIN/python" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
  printf "%s\n%s\n" "$BASE_SITE" "$BUILD_FOLDER" > "$OVERLAY_SITE/turri_codebase.pth"
  # shellcheck disable=SC2086
  "$OVERLAY_BIN/python" -m pip install $MISSING_TOOLS || exit $?
  VENV_BIN="$OVERLAY_BIN"
fi
export PYTHONPATH="$BUILD_FOLDER"
echo "Requirements setup completed in ${SECONDS} seconds (tools: $VENV_BIN)"

echo "===== [6/8] Static checks of the conformance tests ====="
cd "$SCRATCH_DIR" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
cat > "$SCRATCH_DIR/conformance-mypy.ini" <<'INI'
[mypy]
disallow_untyped_defs = True
follow_imports = silent
ignore_missing_imports = True
INI

CHECKS=0
echo "+ $VENV_BIN/ruff format --check --no-cache --isolated --output-format concise $CONFORMANCE_TESTS_FOLDER"
"$VENV_BIN/ruff" format --check --no-cache --isolated --output-format concise "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ $VENV_BIN/ruff check --no-cache --isolated --output-format concise --no-fix $CONFORMANCE_TESTS_FOLDER"
"$VENV_BIN/ruff" check --no-cache --isolated --output-format concise --no-fix "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ $VENV_BIN/mypy --config-file $SCRATCH_DIR/conformance-mypy.ini --cache-dir $SCRATCH_DIR/mypy_cache --no-color-output --show-column-numbers $CONFORMANCE_TESTS_FOLDER"
"$VENV_BIN/mypy" --config-file "$SCRATCH_DIR/conformance-mypy.ini" --cache-dir "$SCRATCH_DIR/mypy_cache" --no-color-output --show-column-numbers "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [7/8] Run the conformance suite ====="
# `-c /dev/null` keeps any pytest/pyproject testpaths in the codebase from widening discovery beyond $CONFORMANCE_TESTS_FOLDER;
# basetemp and cache_dir stay inside $SCRATCH_DIR so $CONFORMANCE_TESTS_FOLDER and $BUILD_FOLDER stay clean.
echo "+ $VENV_BIN/python -m pytest -c /dev/null --basetemp=$SCRATCH_DIR/pytest_tmp -o cache_dir=$SCRATCH_DIR/pytest_cache $CONFORMANCE_TESTS_FOLDER"
OUTPUT="$("$VENV_BIN/python" -m pytest -c /dev/null --basetemp="$SCRATCH_DIR/pytest_tmp" -o cache_dir="$SCRATCH_DIR/pytest_cache" "$CONFORMANCE_TESTS_FOLDER" 2>&1)"
EXIT_CODE=$?
echo "$OUTPUT"

# pytest exits 5 when no tests are collected.
if [ "$EXIT_CODE" -eq 5 ] || echo "$OUTPUT" | grep -qE "collected 0 items|no tests ran"; then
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
