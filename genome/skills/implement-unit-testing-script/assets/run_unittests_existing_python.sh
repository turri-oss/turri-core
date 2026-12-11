#!/usr/bin/env bash
# Unit tests and static checks for an existing Python codebase (`build-into:` in config.turri.yaml).
#
#   run_unittests_existing_python.sh <codebase_folder>
#
# Runs directly in place in <codebase_folder> without copying the repository to /tmp:
# - reuses the codebase's existing virtual environment (.venv or venv), syncing dependencies only when the
#   venv is missing or a dependency manifest is newer than the install stamp (or via fast `uv sync`);
# - excludes turri's non-code folders inside the codebase (.turri/, the ***plain project folder, and any
#   conformance tests folder recorded in .turri/build-into/place.json) from static checks and pytest discovery;
# - runs every static check the codebase has installed and pytest, so one run reports both.
#
# Portable across macOS (bash 3.2), Linux, and Windows (Git Bash).
# Exit codes: 0 all pass; 1 bad usage / missing manifest; 2 folder problem; 69 missing toolchain;
# 80 unit tests passed and only static checks failed; any other non-zero code is the install or test runner's own.

STATIC_CHECKS_FAILED=80

echo "===== [1/6] Toolchain check ====="
PYTHON=""
for CANDIDATE in python3 python; do
  if command -v "$CANDIDATE" >/dev/null 2>&1 && "$CANDIDATE" -c "import sys; assert sys.version_info >= (3, 8)" >/dev/null 2>&1; then
    PYTHON="$(command -v "$CANDIDATE")"
    break
  fi
done
if [ -z "$PYTHON" ] && ! command -v uv >/dev/null 2>&1; then
  echo "Error: Python 3 (and uv) not found on PATH ($PATH)."
  exit 69
fi
[ -n "$PYTHON" ] && echo "Python: $PYTHON ($("$PYTHON" --version 2>&1))"
command -v uv >/dev/null 2>&1 && echo "uv: $(command -v uv) ($(uv --version))"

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

SCRIPT_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
if [ "$(basename "$SCRIPT_DIR")" = "test_scripts" ]; then
  PLAIN_PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
else
  PLAIN_PROJECT_DIR="$SCRIPT_DIR"
fi
PLAIN_REL=""
case "$PLAIN_PROJECT_DIR" in
  "$SOURCE_DIR"/*) PLAIN_REL="${PLAIN_PROJECT_DIR#"$SOURCE_DIR"/}" ;;
esac
if [ -z "$PLAIN_REL" ] && [ -f "$SOURCE_DIR/plain/config.turri.yaml" ]; then
  PLAIN_REL="plain"
fi

CONFORMANCE_REL=""
if [ -f "$SOURCE_DIR/.turri/build-into/place.json" ]; then
  CONFORMANCE_REL="$(sed -n 's/.*"tests"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SOURCE_DIR/.turri/build-into/place.json" 2>/dev/null | head -n 1)"
fi
echo "Excluded non-code folders: .turri${PLAIN_REL:+, $PLAIN_REL}${CONFORMANCE_REL:+, $CONFORMANCE_REL}"

echo "===== [3/6] Enter codebase folder ====="
if ! cd "$SOURCE_DIR" 2>/dev/null; then
  echo "Error: cannot enter '$SOURCE_DIR'."
  exit 2
fi
echo "Working directory: $(pwd)"

echo "===== [4/6] Ensure dependencies are up to date ====="
SECONDS=0
unset PYTHONPATH PYTHONHOME
export PYTHONDONTWRITEBYTECODE=1

VENV_DIR=".venv"
if [ ! -d ".venv" ] && [ -d "venv" ]; then
  VENV_DIR="venv"
fi

if [ -f "uv.lock" ] && command -v uv >/dev/null 2>&1; then
  export UV_PROJECT_ENVIRONMENT="$VENV_DIR" UV_PYTHON_DOWNLOADS=never
  echo "+ uv sync (into $SOURCE_DIR/$VENV_DIR)"
  uv sync || exit $?
else
  if [ ! -d "$VENV_DIR" ]; then
    if [ -z "$PYTHON" ]; then
      echo "Error: no existing $VENV_DIR and no system python3/python available to create one."
      exit 69
    fi
    echo "+ $PYTHON -m venv $VENV_DIR"
    "$PYTHON" -m venv "$VENV_DIR" || exit $?
  fi
  if [ -d "$VENV_DIR/Scripts" ]; then VENV_BIN="$VENV_DIR/Scripts"; else VENV_BIN="$VENV_DIR/bin"; fi
  STAMP="$VENV_DIR/.turri-deps-stamp"
  NEED_INSTALL=0
  [ ! -f "$STAMP" ] && NEED_INSTALL=1
  for MANIFEST in pyproject.toml setup.cfg setup.py requirements.txt requirements-dev.txt dev-requirements.txt; do
    if [ -f "$MANIFEST" ] && [ "$MANIFEST" -nt "$STAMP" ]; then
      NEED_INSTALL=1
    fi
  done
  if [ "$NEED_INSTALL" -eq 1 ]; then
    if [ -f "pyproject.toml" ] || [ -f "setup.cfg" ] || [ -f "setup.py" ]; then
      echo "+ $VENV_BIN/python -m pip install -e '.[dev]' (falling back to -e . if no dev extra)"
      "$VENV_BIN/python" -m pip install -e ".[dev]" || "$VENV_BIN/python" -m pip install -e . || exit $?
    fi
    for REQ in requirements.txt requirements-dev.txt dev-requirements.txt; do
      if [ -f "$REQ" ]; then
        echo "+ $VENV_BIN/python -m pip install -r $REQ"
        "$VENV_BIN/python" -m pip install -r "$REQ" || exit $?
      fi
    done
    touch "$STAMP" 2>/dev/null || true
  else
    echo "Virtual environment $VENV_DIR is up to date with manifests - skipping install."
  fi
fi

if [ -d "$VENV_DIR/Scripts" ]; then VENV_BIN="$VENV_DIR/Scripts"; else VENV_BIN="$VENV_DIR/bin"; fi
echo "Dependency check completed in ${SECONDS}s (venv: $SOURCE_DIR/$VENV_DIR, tools: $VENV_BIN)"

echo "===== [5/6] Static checks ====="
CHECKS=0

if [ -x "$VENV_BIN/ruff" ]; then
  RUFF_EXCLUDES=".turri"
  [ -n "$PLAIN_REL" ] && RUFF_EXCLUDES="$RUFF_EXCLUDES,$PLAIN_REL"
  [ -n "$CONFORMANCE_REL" ] && RUFF_EXCLUDES="$RUFF_EXCLUDES,$CONFORMANCE_REL"
  echo "+ $VENV_BIN/ruff format --check --output-format concise --extend-exclude $RUFF_EXCLUDES ."
  "$VENV_BIN/ruff" format --check --output-format concise --extend-exclude "$RUFF_EXCLUDES" . || CHECKS=1
  echo "+ $VENV_BIN/ruff check --output-format concise --no-fix --extend-exclude $RUFF_EXCLUDES ."
  "$VENV_BIN/ruff" check --output-format concise --no-fix --extend-exclude "$RUFF_EXCLUDES" . || CHECKS=1
elif [ -x "$VENV_BIN/flake8" ]; then
  FLAKE8_EXCLUDES=".venv,venv,.turri,build,dist,*.egg-info"
  [ -n "$PLAIN_REL" ] && FLAKE8_EXCLUDES="$FLAKE8_EXCLUDES,$PLAIN_REL"
  [ -n "$CONFORMANCE_REL" ] && FLAKE8_EXCLUDES="$FLAKE8_EXCLUDES,$CONFORMANCE_REL"
  echo "+ $VENV_BIN/flake8 --extend-exclude=$FLAKE8_EXCLUDES ."
  "$VENV_BIN/flake8" --extend-exclude="$FLAKE8_EXCLUDES" . || CHECKS=1
fi

if [ -x "$VENV_BIN/mypy" ]; then
  MYPY_REGEX="(^\\.turri/"
  [ -n "$PLAIN_REL" ] && MYPY_REGEX="${MYPY_REGEX}|^${PLAIN_REL}/"
  [ -n "$CONFORMANCE_REL" ] && MYPY_REGEX="${MYPY_REGEX}|^${CONFORMANCE_REL}/"
  MYPY_REGEX="${MYPY_REGEX})"
  if [ -f "pyproject.toml" ] && grep -Eq '^[[:space:]]*files[[:space:]]*=' pyproject.toml; then
    echo "+ $VENV_BIN/mypy --no-color-output --show-column-numbers --exclude $MYPY_REGEX"
    "$VENV_BIN/mypy" --no-color-output --show-column-numbers --exclude "$MYPY_REGEX" || CHECKS=1
  else
    echo "+ $VENV_BIN/mypy --no-color-output --show-column-numbers --exclude $MYPY_REGEX ."
    "$VENV_BIN/mypy" --no-color-output --show-column-numbers --exclude "$MYPY_REGEX" . || CHECKS=1
  fi
fi
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - findings above"

echo "===== [6/6] Unit tests ====="
PYTEST_IGNORES=(--ignore=.turri)
[ -n "$PLAIN_REL" ] && PYTEST_IGNORES+=(--ignore="$PLAIN_REL")
[ -n "$CONFORMANCE_REL" ] && PYTEST_IGNORES+=(--ignore="$CONFORMANCE_REL")
if [ -x "$VENV_BIN/pytest" ]; then
  echo "+ $VENV_BIN/python -m pytest ${PYTEST_IGNORES[*]}"
  "$VENV_BIN/python" -m pytest "${PYTEST_IGNORES[@]}"
  TESTS=$?
else
  echo "+ $VENV_BIN/python -m unittest discover"
  "$VENV_BIN/python" -m unittest discover
  TESTS=$?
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
