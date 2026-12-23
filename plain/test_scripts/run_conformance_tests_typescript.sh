#!/usr/bin/env bash
# Supply node:test *.test.ts files in $2. The project supplies the runner and static checks.
# Agent shell, from tests/: prettier --write --no-config <changed-test-files>
# For source files use the unit script's commands from code/ instead.
command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || { echo 'Node.js and npm are required.' >&2; exit 69; }
[ -n "${1:-}" ] && [ -n "${2:-}" ] || { echo "Usage: $0 <build> <tests>" >&2; exit 69; }
suite="$(cd "$2" && pwd)" || exit 69
cd "$1" || exit 69
echo "Build: $PWD; conformance suite: $suite"

# Both scripts reuse this build's install. Never run package lifecycle scripts to verify the build.
key=$(node -e 'const hash = require("node:crypto").createHash("sha256").update(`${process.platform}-${process.arch}-${process.version}`);
  for (const file of ["package.json", "package-lock.json"]) hash.update(require("node:fs").readFileSync(file));
  console.log(hash.digest("hex"))') || exit 1
stamp=node_modules/.turri-install
for pkg in vitest prettier typescript eslint typescript-eslint eslint-plugin-sonarjs; do
  if [ ! -f "node_modules/$pkg/package.json" ] || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$key" ]; then
    if [ -d node_modules ]; then install=(install --no-save); else install=(ci); fi
    npm "${install[@]}" --include=dev --ignore-scripts --prefer-offline --no-audit --no-fund || exit $?
    printf '%s\n' "$key" > "$stamp" || exit 2
    break
  fi
done

# Node detects ESM from the imports. An explicit --input-type would reach test file workers too.
exec node - "$suite" <<'CONFORMANCE'
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { format } from 'prettier';

const suite = realpathSync(process.argv[2]);
const build = process.cwd();
const tools = join(build, 'node_modules');
const files = readdirSync(suite, { recursive: true }).filter(file => file.endsWith('.ts') && statSync(join(suite, file)).isFile()).sort();
const tests = files.filter(file => file.endsWith('.test.ts')).map(file => join(suite, file));
if (!tests.length) {
  console.error(`No conformance test files in ${suite}.`);
  process.exit(1);
}

let failed = false;
for (const name of files) {
  const file = name.split(sep).join('/');
  try {
    const text = readFileSync(join(suite, file), 'utf8');
    const formatted = await format(text, { filepath: file });
    if (formatted === text) continue;
    failed = true;
    const patch = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--', file, '-'], { cwd: suite, input: formatted, encoding: 'utf8' });
    console.log(`Prettier: ${file}\n${patch.stdout?.replace(/^[\s\S]*?(?=@@)/, '') || 'Formatting differs.'}`);
    console.log(`In your shell: prettier --write --no-config './${file.replaceAll("'", "'\\''")}'`);
  } catch (error) { console.error(error); failed = true; }
}

function check(script, ...args) {
  console.log(`+ ${script} ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [join(tools, script), ...args], { cwd: suite, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) failed = true;
}
const scratch = mkdtempSync(join(tmpdir(), 'turri-conformance-'));
try {
  symlinkSync(tools, join(scratch, 'node_modules'), 'junction');
  const eslint = join(scratch, 'eslint.config.mjs');
  writeFileSync(eslint, `import tseslint from 'typescript-eslint';
export default tseslint.config({ files: ['**/*.ts'], extends: [...tseslint.configs.recommended] });`);
  const tsconfig = join(scratch, 'tsconfig.json');
  writeFileSync(tsconfig, JSON.stringify({
    compilerOptions: {
      strict: true, noUncheckedIndexedAccess: true, noEmit: true, target: 'ES2022', module: 'ESNext',
      moduleResolution: 'Bundler', rootDirs: [dirname(suite), build], allowImportingTsExtensions: true,
      skipLibCheck: true, types: ['node'],
    },
    include: [suite],
  }));
  check('eslint/bin/eslint.js', '--no-config-lookup', '--config', eslint, '--max-warnings', '0', '**/*.ts');
  check('typescript/bin/tsc', '-p', tsconfig);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

// Node counts an empty file as a pass. Require a real, non-skipped test in every file.
const pending = new Set(tests);
const stream = run({ files: tests });
stream.on('test:fail', () => { process.exitCode = 1; });
stream.on('test:summary', summary => {
  if (!summary.success) process.exitCode = 1;
  if (summary.file && summary.counts.passed > 0) pending.delete(realpathSync(summary.file));
});
stream.compose(spec).pipe(process.stdout, { end: false });
stream.on('end', () => {
  if (pending.size) {
    console.error(`No passing, non-skipped tests in: ${[...pending].join(', ')}`);
    process.exitCode = 1;
  }
  console.log(`Static checks: ${failed ? 'failed' : 'passed'}; conformance tests: exit ${process.exitCode || 0}`);
  if (!process.exitCode && failed) process.exitCode = 80;
});
CONFORMANCE
