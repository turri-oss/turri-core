#!/usr/bin/env bash
# Supply node:test *.test.ts files in $2. The project supplies the runner and static checks.
# Agent shell, from tests/: prettier --write --no-config <changed-test-files>
# For source files use the unit script's commands from code/ instead.
set -eu
command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || { echo 'Node.js and npm are required.' >&2; exit 69; }
[ -n "${1:-}" ] && [ -n "${2:-}" ] || { echo "Usage: $0 <build> <tests>" >&2; exit 69; }
here="${TURRI_TEST_SCRIPT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
exec node "$here/verification/conformance-tests.mjs" "$1" "$2"
