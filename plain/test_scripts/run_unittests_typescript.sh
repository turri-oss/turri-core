#!/usr/bin/env bash
# Supply src/ and tests/**/*.test.ts only. The project supplies Vitest, TypeScript, ESLint,
# Prettier and the complexity checker. Do not create runner configs or verification scripts.
# Agent shell: prettier --write --config .prettierrc.json <changed-files>
# Check with eslint <changed-files> and tsc -p tsconfig.json.
set -eu
command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || { echo 'Node.js and npm are required.' >&2; exit 69; }
[ -n "${1:-}" ] || { echo "Usage: $0 <build>" >&2; exit 1; }
here="${TURRI_TEST_SCRIPT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
exec node "$here/verification/unit-tests.mjs" "$1"
