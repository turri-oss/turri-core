#!/usr/bin/env bash
# Conformance tests (pytest) for an existing Python codebase (`build-into:` in config.turri.yaml).
#
#   run_conformance_tests_existing_python.sh <codebase_folder> <conformance_tests_folder>
#
# Designed for an existing codebase built in place:
# - NEVER copies <codebase_folder> ($1) to /tmp and reuses its existing .venv (or venv) in place;
# - uses a small temporary scratch folder in /tmp ONLY for pinned conformance static-check configs,
#   mypy and pytest caches;
# - discovers only tests from $2, leaving the application's existing tests alone.
#
# Portable across macOS (bash 3.2), Linux, and Windows (Git Bash).
# Exit codes: 0 pass; 1 zero tests discovered; 2 missing folder;
# 69 bad usage / missing toolchain / unrecoverable setup error; 80 suite passed and only static checks of the tests failed;
# any other non-zero code is the test runner's own.

UNRECOVERABLE_ERROR_EXIT_CODE=69
STATIC_CHECKS_FAILED=80

echo "===== [1/7] Toolchain check ====="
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
echo "===== [3/7] Scratch folder for conformance runner configs & caches ====="
SCRATCH_DIR="$(mktemp -d "/tmp/python_conformance_$(basename "$BUILD_FOLDER").XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
trap 'chmod -R u+w "$SCRATCH_DIR" 2>/dev/null; rm -rf "$SCRATCH_DIR"' EXIT
echo "Scratch folder (configs & caches only; codebase stays in place): $SCRATCH_DIR"

echo "===== [4/7] Ensure codebase venv & conformance tools ====="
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

# Use the same project environment for both suites.
MISSING_TOOLS=""
for TOOL in pytest ruff mypy; do
  [ -x "$VENV_BIN/$TOOL" ] || MISSING_TOOLS="$MISSING_TOOLS $TOOL"
done
if [ -n "$MISSING_TOOLS" ]; then
  echo "Installing conformance tools ($MISSING_TOOLS) in $VENV_DIR..."
  # shellcheck disable=SC2086
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$VENV_BIN/python" $MISSING_TOOLS || exit $?
  else
    "$VENV_BIN/python" -m pip install $MISSING_TOOLS || exit $?
  fi
fi
export PYTHONPATH="$BUILD_FOLDER"
export PYTHONDONTWRITEBYTECODE=1
echo "Requirements setup completed in ${SECONDS} seconds (tools: $VENV_BIN)"

echo "===== [5/7] Static checks of the conformance tests ====="
cd "$BUILD_FOLDER" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
cat > "$SCRATCH_DIR/conformance-mypy.ini" <<'INI'
[mypy]
disallow_untyped_defs = True
follow_imports = silent
ignore_missing_imports = True
INI

CHECKS=0
echo "+ $VENV_BIN/ruff format --diff --no-cache --isolated $CONFORMANCE_TESTS_FOLDER"
(cd "$CONFORMANCE_TESTS_FOLDER" && "$VENV_BIN/ruff" format --diff --no-cache --isolated .) || CHECKS=1
echo "+ $VENV_BIN/ruff check --no-cache --isolated --output-format concise --no-fix $CONFORMANCE_TESTS_FOLDER"
"$VENV_BIN/ruff" check --no-cache --isolated --output-format concise --no-fix "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ $VENV_BIN/mypy --config-file $SCRATCH_DIR/conformance-mypy.ini --cache-dir $SCRATCH_DIR/mypy_cache --no-color-output --show-column-numbers $CONFORMANCE_TESTS_FOLDER"
"$VENV_BIN/mypy" --config-file "$SCRATCH_DIR/conformance-mypy.ini" --cache-dir "$SCRATCH_DIR/mypy_cache" --no-color-output --show-column-numbers "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [6/7] Run the conformance suite ====="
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
