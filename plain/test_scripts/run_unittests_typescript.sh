#!/usr/bin/env bash
# Supply src/ and tests/**/*.test.ts only. The project supplies Vitest, TypeScript, ESLint,
# Prettier and the complexity checker. Do not create runner configs or verification scripts.
# Agent shell: prettier --write --config .prettierrc.json <changed-files>
# Check with eslint <changed-files> and tsc -p tsconfig.json.
command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || { echo 'Node.js and npm are required.' >&2; exit 69; }
[ -n "${1:-}" ] || { echo "Usage: $0 <build>" >&2; exit 1; }
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
export TURRI_INTERFACES="$SCRIPT_DIR/../resources/interface"
cd "$1" || exit 2
echo "Build: $PWD"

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

exec node --input-type=module - <<'UNIT'
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

// These inputs travel with the seeded build. Check them against the reviewed base before using them.
const pinned = {
  '.prettierrc.json': '578ef44dd84bcc9e277f8a1510d0d804aa653794c4183600076c7d05a69a7170',
  'tsconfig.json': '4b41ae53f223749b858090068dd28e7a8835ce818faf4c55335040fd81fc8942',
  'eslint.config.mjs': '7948acc4cc79e3e6acbc804307fe81b9a58cd6d66843fad2807a82d6c03e7e71',
  'scripts/complexity.ts': 'c5e4d0c9155b201f3b74fc9ca093551730439a96adb5502f7c4d8bbf55b693dd',
  'complexity-baseline.json': '002cee67ed3a61c268ac2dbdbf63a077ad97a2c0720b2fe5df3e357d1b7110a7',
};
const full = existsSync('src/sandbox/shell.ts');
if (full) pinned['tests/support/setup.ts'] = 'b80c6897489193f02f5aa4803541c2f7353bebf894d4dcfeb5e3ba64055665fd';
const invalid = new Set();
for (const [file, expected] of Object.entries(pinned)) {
  if (!existsSync(file) || createHash('sha256').update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).digest('hex') !== expected) {
    console.error(`Verification input missing or changed: ${file}. Restore it from the reviewed base.`);
    invalid.add(file);
  }
}
const build = process.cwd();
const tools = join(build, 'node_modules');
const scratch = mkdtempSync(join(tmpdir(), 'turri-unit-'));
let failed = invalid.size > 0;
function run(script, ...args) {
  console.log(`+ ${script} ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [join(tools, script), ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) failed = true;
  return result.status ?? 1;
}
try {
  symlinkSync(tools, join(scratch, 'node_modules'), 'junction');
  writeFileSync(join(scratch, 'package.json'), '{"type":"module"}');
  if (!invalid.has('scripts/complexity.ts') && !invalid.has('complexity-baseline.json')) {
    try {
      const { measure, compare } = await import('./scripts/complexity.ts');
      const files = readdirSync('src', { recursive: true }).filter(file => file.endsWith('.ts'));
      const rows = files.flatMap(file => measure(`src/${file.split(sep).join('/')}`, readFileSync(join('src', file), 'utf8')));
      const { regressions } = compare(rows, JSON.parse(readFileSync('complexity-baseline.json', 'utf8')));
      console.log(`Complexity: ${rows.length} functions, ${regressions.length} regressions`);
      if (!rows.length) throw new Error('No production functions measured');
      for (const error of regressions) console.error(error);
      if (regressions.length) failed = true;
    } catch (error) { console.error(error); failed = true; }
  }

  const files = ['src/**/*.ts', 'tests/**/*.ts'];
  const setup = 'tests/support/setup.ts';
  if (!invalid.has('.prettierrc.json')) {
    const { format } = await import('prettier');
    const options = JSON.parse(readFileSync('.prettierrc.json', 'utf8'));
    for (const dir of ['src', 'tests']) {
      for (const name of readdirSync(dir, { recursive: true })) {
        const file = `${dir}/${name.split(sep).join('/')}`;
        if (!file.endsWith('.ts') || (!full && file === setup)) continue;
        try {
          const text = readFileSync(file, 'utf8');
          const formatted = await format(text, { ...options, filepath: file });
          if (formatted === text) continue;
          failed = true;
          const patch = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--', file, '-'], { input: formatted, encoding: 'utf8' });
          console.log(`Prettier: ${file}\n${patch.stdout?.replace(/^[\s\S]*?(?=@@)/, '') || 'Formatting differs.'}`);
          console.log(`In your shell: prettier --write --config .prettierrc.json '${file.replaceAll("'", "'\\''")}'`);
        } catch (error) { console.error(error); failed = true; }
      }
    }
  }
  if (!invalid.has('tsconfig.json')) {
    const config = { extends: join(build, 'tsconfig.json'), include: [join(build, 'src'), join(build, 'tests')], exclude: full ? [] : [join(build, setup)] };
    const project = join(scratch, 'tsconfig.tests.json');
    writeFileSync(project, JSON.stringify(config));
    run('typescript/bin/tsc', '-p', 'tsconfig.json');
    run('typescript/bin/tsc', '-p', project);
    if (!invalid.has('eslint.config.mjs')) {
      const eslint = join(scratch, 'eslint.config.mjs');
      copyFileSync('eslint.config.mjs', eslint);
      run('eslint/bin/eslint.js', '--no-config-lookup', '--config', eslint, '--max-warnings', '0', ...(full ? [] : ['--ignore-pattern', setup]), ...files);
    }
  }

  if (!invalid.has('tsconfig.json')) {
    try {
      const { default: ts } = await import('typescript');
      const errors = checkInterfaces(ts);
      for (const error of errors) console.error(error);
      console.log(`Interface contract: ${errors.length ? `${errors.length} error(s)` : 'passed'}`);
      if (errors.length) failed = true;
    } catch (error) { console.error(error); failed = true; }
  }

  // Only a complete build has the sandbox process-group cleanup imported by the full setup.
  const partial = join(scratch, 'setup.mjs');
  writeFileSync(partial, `import { afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.TURRI_PROVIDER_RETRY_DELAY = '0';
process.env.TURRI_LEDGER = 'off';
process.env.TURRI_UPDATE_CHECK = 'off';
delete process.env.TURRI_COMMAND_TIMEOUT;
const home = mkdtempSync(join(tmpdir(), 'turri-home-'));
process.env.TURRI_HOME = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));`);
  const vitest = join(scratch, 'vitest.config.mjs');
  const test = { root: build, include: ['tests/**/*.test.ts'], testTimeout: 60000, allowOnly: false,
    setupFiles: [full && !invalid.has(setup) ? join(build, setup) : partial] };
  writeFileSync(vitest, `export default ${JSON.stringify({ test })};`);
  const staticFailed = failed;
  const status = run('vitest/vitest.mjs', 'run', '--config', vitest);
  console.log(`Static checks: ${staticFailed ? 'failed' : 'passed'}; unit tests: exit ${status}`);
  process.exitCode = status || (staticFailed ? 80 : 0);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

// Compare what a consumer receives, not comments on the implementation or the index re-exports.
function checkSdkDocs(ts, program, library, bundle, errors) {
  const complete = existsSync(join(build, 'src', library, 'index.ts'));
  const sections = bundle.split(/^\/\/ (src\/[^\r\n]+\.ts)\r?$/m);
  let listed = 0, checked = 0;
  function declarations(nodes) {
    const result = new Map();
    for (const node of nodes) {
      if (ts.isVariableStatement(node)) {
        for (const variable of node.declarationList.declarations) result.set(variable.name.getText(), node);
      } else if (node.name) result.set(node.name.getText(), node);
    }
    return result;
  }
  function doc(node) {
    const block = node.jsDoc?.at(-1);
    return block?.getText().slice(3, -2).replace(/\n[ \t]*\* ?/g, '\n').replace(/\s+/g, ' ').trim();
  }
  function compare(label, expected, actual) {
    if (!expected) return errors.push(`${label}: SDK declaration missing from ${library}.d.ts`);
    if (!actual) {
      if (complete) errors.push(`${label}: SDK declaration missing from TypeScript output`);
      return;
    }
    checked++;
    const want = doc(expected), got = doc(actual);
    if (want !== got) {
      const problem = want === undefined ? 'unexpected' : got === undefined ? 'missing' : 'changed';
      errors.push(`${label}: ${problem} emitted JSDoc. Match resources/interface/${library}.d.ts; use ordinary comments for file summaries.`);
    }
    if (expected.members) {
      const members = declarations(actual.members ?? []);
      for (const [name, member] of declarations(expected.members)) compare(`${label}.${name}`, member, members.get(name));
    }
  }
  for (let i = 1; i < sections.length; i += 2) {
    const file = sections[i], text = sections[i + 1];
    const sdk = /^\/\/ SDK: (.+)$/m.exec(text);
    if (!sdk) continue;
    const names = sdk[1].split(',').map(name => name.trim());
    listed += names.length;
    const source = program.getSourceFile(join(build, file));
    if (!source) {
      if (complete) errors.push(`${file}: missing SDK source`);
      continue;
    }
    const parse = input => ts.createSourceFile(`${file}.d.ts`, input, ts.ScriptTarget.Latest, true).statements;
    const reference = parse(text);
    const expected = declarations(reference.length && ts.isModuleDeclaration(reference[0]) ? reference[0].body.statements : reference);
    let emitted;
    const result = program.emit(source, (path, content) => {
      if (path.endsWith('.d.ts')) emitted = declarations(parse(content));
    }, undefined, true);
    if (!emitted) {
      const reasons = result.diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '));
      errors.push(`${file}: no declaration output. ${reasons.join(' ')}`);
      continue;
    }
    for (const name of names) compare(`${file}: ${name}`, expected.get(name), emitted.get(name));
  }
  if (!listed) errors.push(`resources/interface/${library}.d.ts: missing SDK: lists`);
  console.log(`SDK documentation: checked ${checked} declarations and members (${complete ? 'complete' : 'partial'} ${library})`);
}

function checkInterfaces(ts) {
  const errors = [];
  const bundles = new Map();
  for (const entry of readdirSync('src', { withFileTypes: true })) {
    const library = entry.name;
    if (!entry.isDirectory() || !readdirSync(join('src', library)).some(f => f.endsWith('.ts'))) continue;
    const file = `${library}.d.ts`;
    const project = join(process.env.TURRI_INTERFACES, file);
    const path = existsSync(project) ? project : join(build, 'resources', 'interface', file);
    const required = library === 'plain' || library === 'system';
    const bundle = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (required && !bundle) errors.push(`Interface contract: missing declaration bundle resources/interface/${file}`);
    else if (required || /^\/\/ SDK: /m.test(bundle)) bundles.set(library, bundle);
  }
  if (!bundles.size) return errors;
  const dtsText = bundles.get('plain') ?? '';

  const cfgRead = ts.readConfigFile(join(build, 'tsconfig.json'), p => readFileSync(p, 'utf8'));
  if (cfgRead.error) return [`Failed to read tsconfig.json`];
  const parsedCfg = ts.parseJsonConfigFileContent(cfgRead.config, ts.sys, build, {
    noEmit: false, declaration: true, emitDeclarationOnly: true, rewriteRelativeImportExtensions: true,
  });

  const virtualDtsPath = join(build, '__turri_plain_interface__.d.ts');
  const norm = p => p.replaceAll('\\', '/');
  const virtualDtsNorm = norm(virtualDtsPath);

  const host = ts.createCompilerHost(parsedCfg.options);
  const origGetSf = host.getSourceFile.bind(host);
  const origFileExists = host.fileExists.bind(host);
  const origReadFile = host.readFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    if (norm(fileName) === virtualDtsNorm) return ts.createSourceFile(fileName, dtsText, languageVersion);
    return origGetSf(fileName, languageVersion, ...rest);
  };
  host.fileExists = fileName => (norm(fileName) === virtualDtsNorm ? true : origFileExists(fileName));
  host.readFile = fileName => (norm(fileName) === virtualDtsNorm ? dtsText : origReadFile(fileName));

  const program = ts.createProgram([...parsedCfg.fileNames, virtualDtsPath], parsedCfg.options, host);
  for (const [library, bundle] of bundles) checkSdkDocs(ts, program, library, bundle, errors);
  if (!bundles.has('plain')) return errors;
  const checker = program.getTypeChecker();
  const dtsSf = program.getSourceFile(virtualDtsPath);
  if (!dtsSf) return [...errors, 'Failed to parse resources/interface/plain.d.ts'];

  const isComplete = existsSync(join(build, 'src', 'plain', 'index.ts'));
  const resolvedSym = sym => (sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
  const isRuntimeSym = sym => Boolean(resolvedSym(sym).flags & ts.SymbolFlags.Value);

  const normalizeBuiltin = name => name.replace(/^import\([^)]+\)\./, '');
  const builtinGenerics = new Set(['Array', 'ReadonlyArray', 'Map', 'Set', 'ReadonlyMap', 'ReadonlySet', 'Generator', 'AsyncGenerator', 'Promise', 'Iterable', 'Iterator', 'Record', 'Pick', 'Omit', 'Partial', 'Required', 'Readonly']);
  const compareTypes = (dType, iType, path, seen = new Set(), depth = 0) => {
    if (dType === iType) return true;
    const key = `${dType.id}:${iType.id}`;
    if (seen.has(key)) return true;
    seen.add(key);
    if (depth > 20) {
      return normalizeBuiltin(checker.typeToString(dType, undefined, ts.TypeFormatFlags.NoTruncation)) ===
        normalizeBuiltin(checker.typeToString(iType, undefined, ts.TypeFormatFlags.NoTruncation));
    }

    if (dType.isUnion() || iType.isUnion()) {
      if (!dType.isUnion() || !iType.isUnion()) return false;
      if (dType.types.length !== iType.types.length) return false;
      const iUsed = new Set();
      return dType.types.every(dt => {
        const idx = iType.types.findIndex((it, k) => !iUsed.has(k) && compareTypes(dt, it, path, seen));
        if (idx === -1) return false;
        iUsed.add(idx);
        return true;
      });
    }
    if (dType.isIntersection() || iType.isIntersection()) {
      if (!dType.isIntersection() || !iType.isIntersection()) return false;
      if (dType.types.length !== iType.types.length) return false;
      const iUsed = new Set();
      return dType.types.every(dt => {
        const idx = iType.types.findIndex((it, k) => !iUsed.has(k) && compareTypes(dt, it, path, seen));
        if (idx === -1) return false;
        iUsed.add(idx);
        return true;
      });
    }

    const dFlags = dType.flags;
    const iFlags = iType.flags;
    const primMask = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.String | ts.TypeFlags.Number |
      ts.TypeFlags.Boolean | ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null |
      ts.TypeFlags.Never | ts.TypeFlags.BigInt | ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol |
      ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral | ts.TypeFlags.BooleanLiteral;
    if ((dFlags & primMask) || (iFlags & primMask)) {
      if ((dFlags & primMask) !== (iFlags & primMask)) return false;
      if (dType.isLiteral() && iType.isLiteral()) return dType.value === iType.value;
      return true;
    }

    if ((dFlags & ts.TypeFlags.TypeParameter) && (iFlags & ts.TypeFlags.TypeParameter)) {
      return dType.symbol?.name === iType.symbol?.name;
    }

    const dSymName = dType.symbol?.name;
    const iSymName = iType.symbol?.name;
    if (dSymName && dSymName === iSymName && builtinGenerics.has(dSymName)) {
      const dArgs = checker.getTypeArguments(dType);
      const iArgs = checker.getTypeArguments(iType);
      if (dArgs.length !== iArgs.length) return false;
      return dArgs.every((da, idx) => compareTypes(da, iArgs[idx], `${path}<${idx}>`, seen, depth + 1));
    }

    const dSigs = dType.getCallSignatures();
    const iSigs = iType.getCallSignatures();
    if (dSigs.length > 0 || iSigs.length > 0) {
      if (dSigs.length !== iSigs.length) return false;
      for (let s = 0; s < dSigs.length; s++) {
        const ds = dSigs[s], is = iSigs[s];
        const dp = ds.getParameters(), ip = is.getParameters();
        if (dp.length !== ip.length) return false;
        for (let p = 0; p < dp.length; p++) {
          const dOpt = Boolean(dp[p].flags & ts.SymbolFlags.Optional) || (dp[p].valueDeclaration && checker.isOptionalParameter(dp[p].valueDeclaration));
          const iOpt = Boolean(ip[p].flags & ts.SymbolFlags.Optional) || (ip[p].valueDeclaration && checker.isOptionalParameter(ip[p].valueDeclaration));
          if (dOpt !== iOpt) return false;
          const dRest = Boolean(dp[p].valueDeclaration?.dotDotDotToken);
          const iRest = Boolean(ip[p].valueDeclaration?.dotDotDotToken);
          if (dRest !== iRest) return false;
          const dPt = checker.getTypeOfSymbolAtLocation(dp[p], dp[p].valueDeclaration ?? dtsSf);
          const iPt = checker.getTypeOfSymbolAtLocation(ip[p], ip[p].valueDeclaration ?? dtsSf);
          let paramOk = compareTypes(dPt, iPt, `${path}.param[${p}]`, seen);
          if (!paramOk && dOpt) {
            const stripUndef = t => {
              if (!t.isUnion()) return t;
              const rest = t.types.filter(m => !(m.flags & ts.TypeFlags.Undefined));
              return rest.length === 1 ? rest[0] : t;
            };
            paramOk = compareTypes(stripUndef(dPt), stripUndef(iPt), `${path}.param[${p}]`, seen);
          }
          if (!paramOk) return false;
        }
        if (!compareTypes(ds.getReturnType(), is.getReturnType(), `${path}.return`, seen)) return false;
      }
      return true;
    }

    const dProps = dType.getProperties();
    const iProps = iType.getProperties();
    if (dProps.length > 0 || iProps.length > 0) {
      const dMap = new Map(dProps.map(p => [p.name, p]));
      const iMap = new Map(iProps.map(p => [p.name, p]));
      if (dMap.size !== iMap.size) return false;
      for (const [name, dp] of dMap) {
        const ip = iMap.get(name);
        if (!ip) return false;
        if (Boolean(dp.flags & ts.SymbolFlags.Optional) !== Boolean(ip.flags & ts.SymbolFlags.Optional)) return false;
        const dPt = checker.getTypeOfSymbolAtLocation(dp, dp.valueDeclaration ?? dtsSf);
        const iPt = checker.getTypeOfSymbolAtLocation(ip, ip.valueDeclaration ?? dtsSf);
        if (!compareTypes(dPt, iPt, `${path}.${name}`, seen)) return false;
      }
      return true;
    }

    const dStr = normalizeBuiltin(checker.typeToString(dType, undefined, ts.TypeFormatFlags.NoTruncation));
    const iStr = normalizeBuiltin(checker.typeToString(iType, undefined, ts.TypeFormatFlags.NoTruncation));
    return dStr === iStr;
  };

  const checkIndexOrigins = (modDecl, implSf) => {
    const expected = new Map();
    if (modDecl.body && ts.isModuleBlock(modDecl.body)) {
      for (const stmt of modDecl.body.statements) {
        if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          const origin = stmt.moduleSpecifier.text;
          for (const el of stmt.exportClause.elements) expected.set(el.name.text, origin);
        }
      }
    }
    const actual = new Map();
    for (const stmt of implSf.statements) {
      if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        let origin = stmt.moduleSpecifier.text;
        if (origin.startsWith('./')) origin = `src/plain/${origin.slice(2)}`;
        for (const el of stmt.exportClause.elements) actual.set(el.name.text, origin);
      }
    }
    for (const [name, expOrigin] of expected) {
      const actOrigin = actual.get(name);
      if (!actOrigin) errors.push(`src/plain/index.ts: missing re-export ${name} from ${expOrigin}`);
      else if (actOrigin !== expOrigin) errors.push(`src/plain/index.ts: re-export ${name} origin mismatch: expected ${expOrigin}, got ${actOrigin}`);
    }
    for (const [name, actOrigin] of actual) {
      if (!expected.has(name)) errors.push(`src/plain/index.ts: unexpected re-export ${name} from ${actOrigin}`);
    }
  };

  for (const stmt of dtsSf.statements) {
    if (!ts.isModuleDeclaration(stmt) || !ts.isStringLiteral(stmt.name)) continue;
    const modName = stmt.name.text;
    const modPath = join(build, modName);
    if (!existsSync(modPath)) {
      if (isComplete) errors.push(`Missing module ${modName}`);
      continue;
    }
    const implSf = program.getSourceFile(modPath);
    if (!implSf) {
      errors.push(`Module ${modName} not included in tsconfig.json`);
      continue;
    }
    const dtsModSym = checker.getSymbolAtLocation(stmt.name);
    const implModSym = checker.getSymbolAtLocation(implSf);
    if (!dtsModSym || !implModSym) {
      errors.push(`Failed to resolve module symbol for ${modName}`);
      continue;
    }

    if (modName === 'src/plain/index.ts') {
      checkIndexOrigins(stmt, implSf);
    }

    const dtsExports = new Map(checker.getExportsOfModule(dtsModSym).map(s => [s.name, s]));
    const implExports = new Map(checker.getExportsOfModule(implModSym).map(s => [s.name, s]));

    for (const name of dtsExports.keys()) {
      if (!implExports.has(name)) errors.push(`${modName}: missing export ${name}`);
    }
    for (const name of implExports.keys()) {
      if (!dtsExports.has(name)) errors.push(`${modName}: unexpected export ${name}`);
    }

    for (const [name, dSym] of dtsExports) {
      const iSym = implExports.get(name);
      if (!iSym) continue;
      const dRuntime = isRuntimeSym(dSym);
      const iRuntime = isRuntimeSym(iSym);
      if (dRuntime !== iRuntime) {
        errors.push(`${modName}: export ${name} kind mismatch (expected ${dRuntime ? 'runtime' : 'type-only'}, got ${iRuntime ? 'runtime' : 'type-only'})`);
        continue;
      }
      if (dRuntime) {
        const dType = checker.getTypeOfSymbolAtLocation(dSym, dSym.valueDeclaration ?? stmt);
        const iType = checker.getTypeOfSymbolAtLocation(iSym, iSym.valueDeclaration ?? implSf);
        if (!compareTypes(dType, iType, `${modName}:${name}`)) {
          errors.push(`${modName}: export ${name} signature/type mismatch`);
        }
      } else {
        const dType = checker.getDeclaredTypeOfSymbol(resolvedSym(dSym));
        const iType = checker.getDeclaredTypeOfSymbol(resolvedSym(iSym));
        if (!compareTypes(dType, iType, `${modName}:${name}`)) {
          errors.push(`${modName}: type ${name} shape/field mismatch`);
        }
      }
    }
  }
  return errors;
}
UNIT
