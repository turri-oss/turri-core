## node-support
- Numeric dot segments, absent major/minor zero. Major >22 or major 22 and minor >=19. `Node`, ok detail `<version>`; missing detail `<version> - turri needs 22.19 or newer`, fix: install a newer Node (https://nodejs.org, or `brew install node`)

## report-checks
- ok ✓, missing ✗, limited !, info ·. `<mark> <name>: <detail>` then each extra line prefixed by four spaces; nonempty non-ok fix prefixed by four spaces and `→ `. Join with LF, append two LFs even for empty input, then verdict without trailing LF.
- `Not ready: 1 thing to fix (✗ above).` / `Not ready: <n> things to fix (✗ above).` / `Ready, with limits (! above).` / `Ready.`

## machine-roots
- macOS: /usr /bin /sbin /System /Library/Apple /Library/Developer /Library/Java /Library/Frameworks /Library/Preferences /private/etc /private/var/db/timezone /private/var/db/dyld /private/var/select /opt/homebrew /opt/local /Applications/Xcode.app /dev
- Linux: /usr /bin /sbin /lib /lib32 /lib64 /libx32 /etc /opt /nix /snap /run/systemd/resolve
- Readable non-Windows: /usr /bin /sbin /lib /lib32 /lib64 /libexec /etc /private/etc /opt/homebrew /opt/local /System /Library/Java /Library/Developer /Applications/Xcode.app /nix /snap /proc/self /proc/cpuinfo /proc/meminfo
- Windows: SystemRoot, ProgramFiles, ProgramFiles(x86), nullish defaults `C:\Windows`, `C:\Program Files`, `C:\Program Files (x86)`.

## missing-command
Whole trimmed lines, command in group 1:
```
^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$
^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$
```

## infer-stack
Ordered name, alternatives, global case-insensitive matches:
```
Python python3,python \b(python|fastapi|django|flask|pytest|pydantic|sqlalchemy|uvicorn)\b
Node node \b(node(\.js)?|typescript|javascript|react|vite|next\.js|express|vue|svelte|npm|vitest|jest|playwright)\b
Java java \b(java|spring( boot)?|maven|gradle|junit|kotlin)\b
Go go \b(golang|go \d+\.\d+|go modules?|written in go)\b
Rust cargo \b(rust|cargo|tokio|axum)\b
C/C++ cc,gcc,clang (\bc\+\+|\bcmake\b|\bgcc\b|\bclang\b|\bwritten in c\b)
Zig zig \bzig\b
Odin odin \bodin\b
Ruby ruby \b(ruby|rails)\b
PHP php \b(php|laravel|symfony)\b
Elixir elixir \b(elixir|phoenix)\b
```
Pins (global, case-insensitive), command and case-sensitive output capture:
```
Go   \bgo (\d+\.\d+(?:\.\d+)?)\b       go version      \bgo(\d+\.\d+(?:\.\d+)?)
Java \bjava (\d+)\b                     java -version   version "(\d+(?:\.\d+)*)
Node \bnode(?:\.js)? (\d+(?:\.\d+)*)\b  node --version  \bv(\d+(?:\.\d+)*)
Rust \brust (\d+\.\d+(?:\.\d+)?)\b     cargo --version \bcargo (\d+\.\d+(?:\.\d+)?)
```

## available-languages
- Python: uv; TypeScript: node, npm; Go: go; Rust: cargo; Java: java. macOS JDK: `/usr/libexec/java_home` exits zero.

## probe-versions
- Use pin table in infer-stack. Clear JAVA_TOOL_OPTIONS to empty; stdout then LF then stderr. Sync timeout 10 s, async no timeout. First-line probes: java -version; go, zig, odin version; ruby, php, mvn -v; others --version.

## inspect-script
- Strip `(^|\s)#.*$` per line. Paths first, global capture:
```
(?:^|[\s"'`$(=])(\/(?:usr|opt|Library|Applications|bin|sbin|lib|etc)\/[\w.+/-]+)
```
- Split commands on `&&`, `||`, semicolon, pipe, `$(` or backtick. First whitespace token after skipping `^[A-Za-z_][A-Za-z0-9_]*=`, exec, export, timeout and `^\d+[smh]?$`. Recognise only:
```
python3 python pip pip3 pytest uv poetry node npm npx yarn pnpm bun deno java javac mvn gradle go cargo rustc cc gcc clang make cmake zig ruby bundle php composer elixir mix dotnet flutter dart swift
```
- Exact findings:
```
names `<path>`, which this machine does not have
runs `<command>`, which is not on this machine's PATH
```
