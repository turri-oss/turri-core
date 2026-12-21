import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { isCredentialFile } from "./credentials.ts";
import { RECORD_FILE } from "../project/index.ts";

/**
 * The check every agent command passes before it runs, on every platform.
 *
 * A command is one string, and no check of its text can say for certain what it will read or write: a path built at
 * run time, a script that reads one from a file, gets past any. So this is the first wall of three, not the only one -
 * the OS sandbox stops what gets past it where the OS has one, and the audit after the command puts back what reached
 * the project. What it is for is the honest mistake and the plain attempt, caught before anything runs, with a reason
 * the agent can act on: a path outside its walls, the code record, a credential file written, software installed on
 * the machine, a process killed that its pulse did not start. Pure: it reads the text and the fence, and runs nothing.
 */

export interface CommandFence {
  /** Where the command starts: the agent's folder. */
  cwd: string;
  /** The role's roots it may read. */
  read: string[];
  /** The role's roots it may write. */
  write: string[];
  /** Its HOME, what `~` and `$HOME` mean. */
  home?: string;
  /** Its TMPDIR, what `$TMPDIR` means. */
  tmp?: string;
  /** Beside the roots: what its shell may write - the home, the TMPDIR, the package caches. Readable too. */
  writable?: string[];
  /** Beside the roots: what of the machine it may read - the system folders, the toolchains. */
  readable?: string[];
  /** Whose paths these are: drive letters, backslashes and any case on Windows. */
  platform?: "posix" | "win32";
  /** Inside the roots, what it may not reach at all - a `build-into:` folder's ***plain project - but for `writable` in it. */
  closed?: string[];
  /** Inside the roots, what it reads but never writes - a `build-into:` folder's own `.git`. */
  readOnly?: string[];
  /**
   * Inside the roots, the code a from-scratch pulse replaces - a `build-into:` folder's `.git` and its ignored build
   * outputs: not reached at all, and git's history refused.
   */
  sealed?: string[];
}

export type CheckRule = "path" | "record" | "credential" | "install" | "system" | "kill" | "history";

export type CheckResult = { ok: true } | { ok: false; rule: CheckRule; reason: string };

/** Devices any command may use. */
const DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/stdin", "/dev/stdout", "/dev/stderr", "/dev/tty", "/dev/fd"];

/**
 * The top-level folders a path is taken to name something on disk under - beside the fence's own and what exists here.
 * `/api/v1` in a curl or `/orders/1` in a JSON body names a route, not a file, and is let through.
 */
const KNOWN_TOPS = new Set([
  "Users",
  "home",
  "root",
  "etc",
  "var",
  "tmp",
  "private",
  "opt",
  "usr",
  "bin",
  "sbin",
  "lib",
  "lib32",
  "lib64",
  "libexec",
  "System",
  "Library",
  "Applications",
  "Volumes",
  "mnt",
  "media",
  "srv",
  "proc",
  "sys",
  "dev",
  "run",
  "boot",
  "snap",
  "nix",
  "cores",
]);

/** Programs that run the command after them. */
const WRAPPERS = new Set(["env", "exec", "time", "nohup", "command", "nice", "setsid", "xargs", "timeout", "stdbuf", "builtin", "caffeinate"]);

/** The system's package managers, and what they install with. */
const SYSTEM_PACKAGE_MANAGERS = new Set([
  "brew",
  "apt",
  "apt-get",
  "aptitude",
  "dnf",
  "yum",
  "apk",
  "pacman",
  "port",
  "choco",
  "winget",
  "scoop",
  "zypper",
  "snap",
  "flatpak",
  "nix-env",
  "pkg",
  "pkg_add",
  "emerge",
]);
const SYSTEM_INSTALL_WORDS = new Set(["install", "add", "upgrade", "update", "reinstall", "tap", "-S", "-Sy", "-Syu", "-U", "-i"]);

/** Toolchain managers: what installs a toolchain outside the project. */
const TOOLCHAIN_MANAGERS = new Set(["nvm", "sdk", "pyenv", "rbenv", "rvm", "volta", "fnm", "asdf", "mise", "rtx", "jenv", "goenv", "nodenv"]);

const GLOBAL_FLAGS = new Set(["-g", "--global", "--location=global"]);

const INSTALLER_FILE = /\.(run|pkg|msi|dmg)$/i;

/** A word as the shell would see it, quotes taken off. */
function words(segment: string): string[] {
  return (segment.match(/"[^"]*"|'[^']*'|[^\s"']+(?:(?:"[^"]*"|'[^']*')[^\s"']*)*/g) ?? []).map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
}

/**
 * The simple commands a command line is made of, in order: split on `;`, `&&`, `||`, `|`, `&`, newlines and subshells
 * where the shell reads them - not in a string, so `grep "a\|b.run"` is one command - each cut from the command itself.
 * A here-document's body that is a file's text is none.
 */
function segments(command: string): string[] {
  const code = shellCode(command);
  const found: string[] = [];
  let start = 0;
  const cut = (end: number) => {
    if (code.slice(start, end).trim() !== "") found.push(command.slice(start, end).trim());
  };
  for (const match of code.matchAll(/&&|\|\||[;|&\n()`]|\$\(/g)) {
    cut(match.index);
    start = match.index + match[0].length;
  }
  cut(code.length);
  return found;
}

/**
 * The simple commands a command line runs: its own, and those of each script it hands a shell as a word - `bash -c
 * "cd app; pip install --user x"`, `eval "..."` - which a string hides from the shell reading the line.
 */
function simpleCommands(command: string, depth = 0): string[] {
  const own = segments(command);
  if (depth >= 3) return own;
  return own.flatMap((segment) => {
    const script = scriptOf(segment);
    return script === undefined ? [segment] : [segment, ...simpleCommands(script, depth + 1)];
  });
}

/** The script a simple command hands a shell to run: `sh -c '<script>'`, `bash -lc "<script>"`, `eval <script>`. */
function scriptOf(segment: string): string | undefined {
  const found = programOf(segment);
  if (found === undefined) return undefined;
  if (found.program === "eval") return found.args.length > 0 ? found.args.join(" ") : undefined;
  if (!/^(ba|z|da|k)?sh$/.test(found.program)) return undefined;
  const at = found.args.findIndex((arg) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg));
  return at === -1 ? undefined : found.args[at + 1];
}

/** A simple command's program and arguments, past assignments, wrappers and their own options. */
function programOf(segment: string): { program: string; args: string[]; sudo: boolean } | undefined {
  let all = words(segment);
  let sudo = false;
  for (;;) {
    const first = all[0];
    if (first === undefined) return undefined;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) all = all.slice(1);
    else if (first === "sudo" || first === "doas") {
      sudo = true;
      all = all.slice(1);
      while (all[0] !== undefined && all[0].startsWith("-")) all = all.slice(1);
    } else if (WRAPPERS.has(first)) {
      all = all.slice(1);
      while (all[0] !== undefined && (/^-/.test(all[0]) || /^\d+[smhd]?$/.test(all[0]))) all = all.slice(1);
    } else break;
  }
  const [program, ...args] = all;
  if (program === undefined) return sudo ? { program: "", args: [], sudo } : undefined;
  return { program: program.split(/[\\/]/).pop()!, args, sudo };
}

/** Why one simple command installs software outside the project, or nothing when it does not. */
function installIn(segment: string): string | undefined {
  const found = programOf(segment);
  if (found === undefined) return undefined;
  const { program, args, sudo } = found;
  const has = (...wanted: string[]) => wanted.some((word) => args.includes(word));
  if (sudo) return "sudo runs it as the machine's administrator";
  if (SYSTEM_PACKAGE_MANAGERS.has(program)) {
    if (program === "pkg_add" || args.some((arg) => SYSTEM_INSTALL_WORDS.has(arg))) return `${program} installs into the system`;
    return undefined;
  }
  if (
    TOOLCHAIN_MANAGERS.has(program) &&
    (has("install") ||
      (program === "asdf" && has("plugin")) ||
      ((program === "mise" || program === "rtx") && has("use") && args.some((arg) => GLOBAL_FLAGS.has(arg))))
  ) {
    return `${program} installs a toolchain on the machine`;
  }
  if (program === "rustup" && (has("install") || (has("target", "component", "toolchain") && has("add", "install"))))
    return "rustup installs a toolchain on the machine";
  if (program === "corepack" && (has("enable") || (has("install") && args.some((arg) => GLOBAL_FLAGS.has(arg)))))
    return "corepack installs package managers on the machine";
  if ((program === "npm" || program === "pnpm" || program === "bun") && args.some((arg) => GLOBAL_FLAGS.has(arg)))
    return `${program} ${args.join(" ")} installs globally`;
  if (program === "yarn" && args[0] === "global") return "yarn global installs globally";
  const pipArgs =
    program === "pip" || program === "pip3"
      ? args
      : /^python(\d+(\.\d+)?)?$/.test(program) && args[0] === "-m" && /^pip3?$/.test(args[1] ?? "")
        ? args.slice(2)
        : undefined;
  if (pipArgs !== undefined && pipArgs.includes("install") && (pipArgs.includes("--user") || pipArgs.includes("--break-system-packages")))
    return "pip installs into the user's or the system's Python";
  if (program === "pipx" && args.some((arg) => ["install", "inject", "upgrade", "ensurepath", "reinstall"].includes(arg)))
    return "pipx installs on the machine";
  if (program === "gem" && has("install")) return "gem install installs outside the project - use Bundler";
  if (program === "installer" || program === "msiexec" || (program === "hdiutil" && has("attach"))) return `${program} runs an installer`;
  if (INSTALLER_FILE.test(program) || ((program === "sh" || program === "bash" || program === "open") && args.some((arg) => INSTALLER_FILE.test(arg))))
    return "it runs an installer";
  return undefined;
}

/** The files a shell reads as it starts, and the system's own configuration: what changes the person's environment. */
const PROFILE_FILE =
  /(^|[\/])\.(bashrc|bash_profile|bash_login|profile|zshrc|zprofile|zshenv|zlogin|kshrc|cshrc|tcshrc)$|(^|[\/])\.config[\/]fish[\/]|^\/etc\//;

/** Why one simple command changes a setting of the machine's, or nothing when it does not. */
function systemSettingIn(segment: string): string | undefined {
  const found = programOf(segment);
  if (found === undefined) return undefined;
  const { program, args } = found;
  const has = (...wanted: string[]) => wanted.some((word) => args.includes(word));
  if (program === "defaults" && has("write", "delete", "import", "rename")) return "defaults writes the machine's settings";
  if (program === "launchctl" && args.some((arg) => !["list", "print", "print-disabled", "blame", "help", "version"].includes(arg) && !arg.startsWith("-")))
    return "launchctl changes the machine's services";
  if (
    program === "systemctl" &&
    args.some((arg) =>
      ["enable", "disable", "start", "stop", "restart", "reload", "mask", "unmask", "set-default", "set-property", "edit", "daemon-reload"].includes(arg),
    )
  )
    return "systemctl changes the machine's services";
  if (program === "sysctl" && (has("-w") || args.some((arg) => /^[\w.]+=/.test(arg)))) return "sysctl changes the kernel's settings";
  if (
    [
      "scutil",
      "networksetup",
      "pmset",
      "nvram",
      "csrutil",
      "spctl",
      "systemsetup",
      "update-alternatives",
      "chsh",
      "dscl",
      "visudo",
      "usermod",
      "useradd",
      "passwd",
      "timedatectl",
      "hostnamectl",
    ].includes(program) &&
    args.length > 0
  ) {
    const reads = ["--get", "-get", "-getcomputername", "status", "-g", "--list", "--display", "--query", "show", "-read", "-list"];
    if (!args.some((arg) => reads.includes(arg) || arg.startsWith("-get"))) return `${program} changes the machine's settings`;
  }
  if (program === "xcode-select" && has("--switch", "-s", "--reset", "-r", "--install")) return "xcode-select changes the machine's developer tools";
  if (program === "git" && has("config") && has("--global", "--system")) return "git config --global changes the person's git settings";
  if ((program === "npm" || program === "pnpm" || program === "yarn") && has("config") && has("set", "delete", "edit"))
    return `${program} config changes the person's ${program} settings`;
  if ((program === "pip" || program === "pip3") && has("config") && has("set", "unset", "edit")) return "pip config changes the person's pip settings";
  if (program === "mise" && has("settings", "trust")) return "mise changes the person's mise settings";
  return undefined;
}

/**
 * Why a command line changes the machine - installs software outside the project, or changes a setting of the
 * machine's or the person's environment - or nothing when it does not. The project's own dependencies, installed into
 * the project (npm install, a venv, mvn, cargo), change nothing of the machine's. turri changes the machine nowhere: not
 * an agent, not the chat, not a launch - what the machine lacks is the person's to install, in their own words.
 */
export function machineChange(command: string): string | undefined {
  if (runsDownload(command)) return "it runs a script downloaded from the web";
  for (const segment of simpleCommands(command)) {
    const why = installIn(segment) ?? systemSettingIn(segment);
    if (why !== undefined) return why;
  }
  for (const part of command.split(/&&|\|\||[;\n]/)) {
    const profile = writeTargets(part).find((target) => PROFILE_FILE.test(target.replace(/^~|^\$HOME|^\$\{HOME\}/, "")));
    if (profile !== undefined) return `it writes ${profile}, which sets the person's environment`;
  }
  return undefined;
}

/** The .plain file a command line writes - a ***plain module or a test plain file - or nothing when it writes none. */
export function writesPlain(command: string): string | undefined {
  for (const part of command.split(/&&|\|\||[;\n]/)) {
    const found = writeTargets(part).find((target) => target.replace(/["']/g, "").endsWith(".plain"));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Programs that only read what they are pointed at: run on built code, they start nothing of it. */
const READERS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "grep",
  "rg",
  "find",
  "git",
  "wc",
  "diff",
  "tree",
  "file",
  "stat",
  "du",
  "jq",
  "echo",
  "pwd",
  "true",
  "test",
  "[",
]);

/**
 * The path in plain_modules a command line runs in or from - `cd` there and run something, a program or its arguments
 * there, an environment variable pointing there - or nothing when it only reads there, or does not go there. The code in
 * plain_modules is what a pulse may be writing, and nobody launched it.
 */
export function runsBuiltCode(command: string): string | undefined {
  let inBuilt: string | undefined;
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part
      .trim()
      .split(/\s+/)
      .filter((word) => word !== "")
      .map((word) => word.replace(/^["']|["']$/g, ""));
    let at = 0;
    while (at < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[at]!)) {
      if (words[at]!.includes("plain_modules")) return words[at]!.slice(words[at]!.indexOf("=") + 1);
      at += 1;
    }
    const program = words[at];
    if (program === undefined) continue;
    const args = words.slice(at + 1);
    if (program === "cd" || program === "pushd") {
      const to = args[0];
      if (to !== undefined && to.includes("plain_modules")) inBuilt = to;
      else if (to !== undefined) inBuilt = undefined;
      continue;
    }
    const name = program.split("/").pop()!;
    if (program.includes("plain_modules")) return program;
    if (READERS.has(name)) continue;
    const there = args.find((arg) => arg.includes("plain_modules"));
    if (there !== undefined) return there;
    if (inBuilt !== undefined) return inBuilt;
  }
  return undefined;
}

/** What turri says when a command would change the machine: what it does instead. */
export function machineChangeReason(why: string): string {
  return (
    `turri changes nothing of this machine's - ${why}. Nothing is installed by turri, and no setting of the machine's or the ` +
    "person's environment is changed: that is theirs to do. Find out what is there instead - off the PATH, another name for " +
    "the same tool (python for python3), a version manager's folder - and use it, or give the person the exact command to " +
    "run themselves, and go on once they say it is done."
  );
}

/** Downloads run as programs: a script piped to a shell or an interpreter, or run from a download. */
const PIPED_DOWNLOAD = /\b(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?((?:ba|z|da|k)?sh|python[\d.]*|perl|ruby|node)\b([^|;&\n]*)/g;
const RUN_DOWNLOAD = /\b(ba|z|da|k)?sh\s+(-\w+\s+)*["']?\$\(\s*(curl|wget)\b|<\(\s*(curl|wget)\b/;

/**
 * The option that gives an interpreter its code on the command line, so what is piped to it is data it reads - `curl
 * localhost:8000/links | python3 -c 'import json, sys; ...'`, `| python3 -m json.tool`, `| node -e`, `| perl -ne`.
 */
const CODE_OPTIONS: Array<[RegExp, RegExp]> = [
  [/^(ba|z|da|k)?sh$/, /^-[a-zA-Z]*c[a-zA-Z]*$/],
  [/^python/, /^-[a-zA-Z]*[cm]$/],
  [/^node$/, /^(-[a-zA-Z]*[ep][a-zA-Z]*|--eval|--print)$/],
  [/^(perl|ruby)$/, /^-[a-zA-Z]*[eE][a-zA-Z]*$/],
];

/** Whether a command line runs what it downloads: piped to a shell or an interpreter that runs it, or run from it. */
function runsDownload(command: string): boolean {
  if (RUN_DOWNLOAD.test(command)) return true;
  for (const match of shellCode(command).matchAll(PIPED_DOWNLOAD)) {
    const interpreter = match[1]!;
    const options: string[] = [];
    for (const word of words(match[2]!)) {
      if (!word.startsWith("-") || word === "-") break;
      options.push(word);
    }
    const code = CODE_OPTIONS.find(([program]) => program.test(interpreter))?.[1];
    if (code === undefined || !options.some((option) => code.test(option))) return true;
  }
  return simpleCommands(command).some((segment) => {
    const script = scriptOf(segment);
    return script !== undefined && script !== command && runsDownload(script);
  });
}

/** Killing by name, or by what holds a port. */
const KILL_BY_LOOKUP = /\bkill\b[^;&|\n]*(\$\(|`)\s*(lsof|fuser|pgrep|pidof|ss|netstat)\b/;
const LOOKUP_TO_KILL = /\b(lsof|pgrep|pidof|fuser|ss|netstat)\b[^;&\n]*\|\s*xargs\s+(-\S+\s+)*kill\b/;

/** A here-document's start: `<<'EOF'`, `<<-"END"`, `<<EOF` - not a here-string's `<<<`. */
const HEREDOC = /(?<!<)<<(-?)\s*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][A-Za-z0-9_]*))/g;
/** The programs whose here-document is a file's text: they write it out, and run nothing in it. */
const DATA_SINKS = new Set(["cat", "tee"]);

/**
 * The command as the shell reads its operators, the same length: what quotes hold has its `<`, `>`, `|`, `&`, `;` and
 * newlines put out of the way - a `>` in `grep "</content>"` redirects nothing, a `;` in a string ends no command - and
 * the body of a here-document fed to cat or tee with a quoted delimiter, so not expanded, is blanked: it is the text of
 * a file being written, and a `../lib/logger` or a `>` in it is code, not a path or a redirection. A `$(...)` in double
 * quotes, an unquoted delimiter's body and a here-document fed to a shell run as shell, and are read as they are. One
 * with a quoted delimiter fed to anything else - `python3 - <<'EOF'`, `node`, `ruby` - is that program's code, never the
 * shell's: its operators are put out of the way, and its quotes, so they leave the shell's reading of the rest alone -
 * `bodies` says where each is, a program's paths to be checked and nothing else.
 */
function readShell(command: string): { code: string; bodies: Array<{ from: number; to: number }> } {
  const lines = command.split("\n");
  let code = "";
  /** The shell's own text since the last program's body: read as one, a string spanning lines and all. */
  let shell = "";
  const bodies: Array<{ from: number; to: number }> = [];
  const line = (index: number) => lines[index]! + (index < lines.length - 1 ? "\n" : "");
  for (let index = 0; index < lines.length; index += 1) {
    shell += line(index);
    // The here-documents this line opens, in order: each body runs to its delimiter alone on a line.
    const opened: Array<{ delimiter: string; strip: boolean; body: "data" | "shell" | "program" }> = [];
    for (const match of maskQuotes(lines[index]!).matchAll(HEREDOC)) {
      const quoted = match[2] ?? match[3];
      const before =
        lines[index]!.slice(0, match.index)
          .split(/&&|\|\||[;|]/)
          .pop() ?? "";
      const program = programOf(before)?.program;
      const body = quoted === undefined || program === undefined || /^(ba|z|da|k)?sh$/.test(program) ? "shell" : DATA_SINKS.has(program) ? "data" : "program";
      opened.push({ delimiter: quoted ?? match[4]!, strip: match[1] === "-", body });
    }
    for (const heredoc of opened) {
      while (index + 1 < lines.length) {
        index += 1;
        const text = lines[index]!;
        if ((heredoc.strip ? text.replace(/^\t+/, "") : text) === heredoc.delimiter) {
          shell += line(index);
          break;
        }
        if (heredoc.body === "shell") shell += line(index);
        else if (heredoc.body === "data") shell += line(index).replace(/[^\n]/g, " ");
        else {
          code += maskQuotes(shell);
          shell = "";
          bodies.push({ from: code.length, to: code.length + line(index).length });
          code += line(index).replace(/[<>|&;'"`]/g, " ");
        }
      }
    }
  }
  return { code: code + maskQuotes(shell), bodies };
}

export function shellCode(command: string): string {
  return readShell(command).code;
}

/** `text` with what its quotes hold out of the shell's way: operators and newlines in a string are a space each. */
function maskQuotes(text: string): string {
  let out = "";
  let quote: "'" | '"' | undefined;
  /** Inside double quotes, a command substitution runs: read as it is to the end of the string. */
  let substituting = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quote === undefined) {
      if (char === "\\" && at + 1 < text.length) {
        out += char + text[at + 1]!;
        at += 1;
        continue;
      }
      if (char === "'" || char === '"') quote = char;
      out += char;
      continue;
    }
    if (quote === '"' && char === "\\" && at + 1 < text.length) {
      out += char + (substituting ? text[at + 1]! : maskedChar(text[at + 1]!));
      at += 1;
      continue;
    }
    if (char === quote) {
      quote = undefined;
      substituting = false;
      out += char;
      continue;
    }
    if (quote === '"' && (char === "`" || (char === "$" && text[at + 1] === "("))) substituting = true;
    out += substituting ? char : maskedChar(char);
  }
  return out;
}

function maskedChar(char: string): string {
  return /[<>|&;\n]/.test(char) ? " " : char;
}

/** One check, the paths of one platform. */
class Paths {
  readonly path: typeof posix;
  readonly win: boolean;
  constructor(platform: "posix" | "win32") {
    this.win = platform === "win32";
    this.path = this.win ? win32 : posix;
  }
  within(target: string, root: string): boolean {
    const a = this.win ? this.path.resolve(target).toLowerCase() : this.path.resolve(target);
    const b = this.win ? this.path.resolve(root).toLowerCase() : this.path.resolve(root);
    const sep = this.path.sep;
    return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
  }
  inside(target: string, roots: string[]): boolean {
    return roots.some((root) => this.within(target, root));
  }
}

/** The variables a command line set itself, as it set them - undefined for one set to what only running it tells. */
type Known = Map<string, string | undefined>;

/**
 * A word with its `~` and variables put in: `$HOME` and `$TMPDIR` as the fence has them, and what the command line set
 * itself before it (`D=$TMPDIR/t; cd $D`). Nothing when a variable cannot be known - one from outside the line, one set
 * to `$(...)` - or the word is worked out at run time.
 */
function expanded(word: string, fence: CommandFence, known: Known): string | undefined {
  let path = word;
  if (path === "~" || path.startsWith("~/")) {
    if (fence.home === undefined) return undefined;
    path = fence.home + path.slice(1);
  }
  let unknown = false;
  path = path.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (_whole, braced: string | undefined, bare: string | undefined) => {
    const name = braced ?? bare!;
    const value = name === "HOME" ? fence.home : name === "TMPDIR" ? fence.tmp : known.get(name);
    if (value === undefined) unknown = true;
    return value ?? "";
  });
  // A variable we cannot know, a substitution or a glob: told apart at run time, by the sandbox.
  return unknown || /[$`]/.test(path) ? undefined : path;
}

/** What a word that names a path names, from `cwd`; nothing when it cannot be told - from a folder the line cannot tell, too. */
function resolveWord(word: string, cwd: string | undefined, fence: CommandFence, paths: Paths, known: Known = new Map()): string | undefined {
  const path = expanded(word, fence, known);
  if (path === undefined || (cwd === undefined && !paths.path.isAbsolute(path))) return undefined;
  // On Windows the shell is Git Bash, whose /dev/null and streams are its own devices - not C:\dev on the disk.
  if (paths.win && DEVICES.some((device) => path === device || path.startsWith(`${device}/`))) return undefined;
  return paths.path.resolve(cwd ?? "", path);
}

/** The variables a simple command sets, when that is all it does: `D=$TMPDIR/t1`, `export A=1 B=2`. */
function assignments(segment: string): Array<[string, string]> | undefined {
  const all = words(segment);
  const set = all[0] === "export" ? all.slice(1) : all;
  if (set.length === 0 || !set.every((word) => /^[A-Za-z_]\w*=/.test(word))) return undefined;
  return set.map((word) => [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)]);
}

/** The words of a command that name paths: absolute, home- or TMPDIR-relative, or climbing with `..` - in quotes too. */
/** The words of a command that may be relative paths - `plain/app.plain`, `plain` - quoted or not. */
function relativeWords(text: string): string[] {
  const unquoted = text.replace(/"([^"\n]*)"|'([^'\n]*)'/g, (_whole, a: string | undefined, b: string | undefined) => ` ${a ?? b ?? ""} `);
  return [...unquoted.matchAll(/(?:^|(?<=[\s=(<>:,]))([\w.@+-][\w.@+\/\\-]*)/g)].map((match) => match[1]!).filter((word) => !word.startsWith("-"));
}

function pathWords(text: string, paths: Paths, fence: CommandFence): string[] {
  const found: string[] = [];
  // A quoted string that is one path, spaces and all: "C:\Program Files\node\node.exe".
  let rest = text.replace(/"([^"\n]*)"|'([^'\n]*)'/g, (whole, a: string | undefined, b: string | undefined) => {
    const inner = a ?? b ?? "";
    if (/^([A-Za-z]:[\\/]|\/(?!\/)|~\/)/.test(inner) && !/\s-/.test(inner)) {
      found.push(inner);
      return " ".repeat(whole.length);
    }
    return ` ${inner} `;
  });
  const boundary = `(?:^|(?<=[\\s'"=(<>:,\\[{]))`;
  const stop = `[^\\s'"\`;|&<>(){},\\]]*`;
  const patterns = [
    new RegExp(`${boundary}(\\/(?!\\/)${stop})`, "g"),
    new RegExp(`${boundary}(~(?:\\/${stop})?)(?=$|[\\s'"\`;|&<>(){},\\]])`, "g"),
    new RegExp(`${boundary}(\\$\\{?(?:HOME|TMPDIR)\\}?(?:\\/${stop})?)`, "g"),
    new RegExp(`${boundary}((?:${stop}[\\/\\\\])?\\.\\.(?:[\\/\\\\]${stop})?)(?=$|[\\s'"\`;|&<>(){},\\]])`, "g"),
  ];
  if (paths.win) patterns.push(new RegExp(`(?<![\\w])([A-Za-z]:[\\\\/]${stop})`, "g"));
  for (const pattern of patterns) {
    for (const match of rest.matchAll(pattern)) found.push(match[1]!);
  }
  rest = "";
  const fenceTops = new Set(
    [...fence.read, ...fence.write, ...(fence.writable ?? []), ...(fence.readable ?? [])].map((root) => root.split(/[\\/]/).filter(Boolean)[0]),
  );
  return found.filter((word) => {
    // The root alone - a slash in code (`case '/':`), a route, `ls /` - reads nothing but the names of the system's own
    // folders; written to, it is a write target, and checked as one.
    if (word === "/") return false;
    if (!word.startsWith("/") || paths.win) return true;
    // A path that names something on disk: under a known top folder, one of the fence's, or one that is there.
    const top = word.split("/").filter(Boolean)[0];
    if (top === undefined) return true;
    return KNOWN_TOPS.has(top) || fenceTops.has(top) || existsSync(`/${top}`);
  });
}

/**
 * The options of the programs that write which take the next word as their value - a size, a mode, a date, a reference
 * file - never a file written: `truncate -s 1073741825 big.mp4` writes big.mp4 alone. `-t` names the folder cp, mv,
 * install and ln write into.
 */
const VALUE_OPTIONS: Record<string, string[]> = {
  truncate: ["-s", "-r"],
  touch: ["-t", "-d", "-r"],
  mkdir: ["-m"],
  install: ["-m", "-o", "-g", "-S", "-t"],
  cp: ["-S", "-t"],
  mv: ["-S", "-t"],
  ln: ["-S", "-t"],
};

/** The words a simple command writes to: redirections, tee, the target of cp and mv, a file edited in place. */
function writeTargets(segment: string): string[] {
  const targets: string[] = [];
  for (const match of segment.matchAll(/(?:^|[^<>&\d])(?:\d|&)?>>?\|?\s*("[^"]*"|'[^']*'|[^\s;|&<>()]+)/g)) {
    targets.push(match[1]!.replace(/^["']|["']$/g, ""));
  }
  for (const part of segments(segment)) {
    const found = programOf(part);
    if (found === undefined) continue;
    const { program, args } = found;
    // A redirection among its words - `2>/dev/null`, `>out.txt` - is the shell's, read above: never an operand; nor is an
    // option's value.
    const valued = VALUE_OPTIONS[program] ?? [];
    const operands: string[] = [];
    let into: string | undefined;
    for (let at = 0; at < args.length; at += 1) {
      const arg = args[at]!;
      if (valued.includes(arg)) {
        if (arg === "-t" && program !== "touch") into = args[at + 1];
        at += 1;
      } else if (!arg.startsWith("-") && !/^(\d|&)?[<>]/.test(arg)) operands.push(arg);
    }
    if (into !== undefined) targets.push(into);
    else if (program === "tee") targets.push(...operands);
    else if ((program === "cp" || program === "mv" || program === "install" || program === "ln") && operands.length >= 2)
      targets.push(operands[operands.length - 1]!);
    else if (["touch", "rm", "rmdir", "mkdir", "truncate", "chmod", "chown"].includes(program))
      targets.push(...operands.slice(program === "chmod" || program === "chown" ? 1 : 0));
    else if ((program === "sed" || program === "perl") && args.some((arg) => /^-p?i/.test(arg))) targets.push(...operands.slice(1));
  }
  return targets;
}

function refusal(rule: CheckRule, reason: string): CheckResult {
  return { ok: false, rule, reason };
}

/** The folders a refusal names: what the command may reach. */
function reach(fence: CommandFence): string {
  const list = (dirs: string[]) => dirs.map((dir) => `\`${dir}\``).join(", ");
  const own = fence.write.length > 0 ? `It may read ${list(fence.read)} and write ${list(fence.write)}` : `It may read ${list(fence.read)} and write nothing`;
  return `${own}, beside its home (\`~\`), \`$TMPDIR\` and the machine's system folders and toolchains.`;
}

/** git's commands that read or put back what its history holds: what a from-scratch pulse may not run. */
const GIT_HISTORY = new Set([
  "log",
  "show",
  "diff",
  "restore",
  "checkout",
  "switch",
  "stash",
  "reset",
  "revert",
  "cherry-pick",
  "blame",
  "annotate",
  "cat-file",
  "rev-list",
  "reflog",
  "archive",
  "grep",
  "ls-tree",
  "ls-files",
  "whatchanged",
  "format-patch",
  "bundle",
  "rebase",
  "merge",
  "pull",
  "fetch",
  "clone",
  "worktree",
  "difftool",
  "shortlog",
  "range-diff",
  "fsck",
  "unpack-objects",
]);

/** Why one simple command reads git's history, or nothing when it does not. */
function readsGitHistory(segment: string): string | undefined {
  const found = programOf(segment);
  if (found === undefined || found.program !== "git") return undefined;
  const args = [...found.args];
  // git's own options before its command: `-C <dir>`, `-c <name=value>`, `--git-dir=<dir>`, `--no-pager`.
  while (args[0] !== undefined && args[0].startsWith("-")) {
    const option = args.shift()!;
    if (option === "--git-dir" || option.startsWith("--git-dir=") || option === "--work-tree" || option.startsWith("--work-tree="))
      return `git ${option.split("=")[0]}`;
    if (option === "-C" || option === "-c") args.shift();
  }
  const command = args[0];
  return command !== undefined && GIT_HISTORY.has(command) ? `git ${command}` : undefined;
}

/** Check one command line against a role's fence: `{ ok: true }`, or which rule it breaks and what to do instead. */
export function checkCommand(command: string, fence: CommandFence): CheckResult {
  const commandPaths = new CommandPaths(fence);

  if (command.includes(RECORD_FILE)) {
    return refusal(
      "record",
      `${RECORD_FILE} is the harness's record of what the code is built from: no agent reads or writes it, and nothing in it is yours to go by.`,
    );
  }

  // Built again from scratch, the code it replaces is out of reach: git's history first, which holds it all.
  if ((fence.sealed ?? []).length > 0) {
    for (const segment of simpleCommands(command)) {
      const why = readsGitHistory(segment);
      if (why !== undefined) {
        return refusal(
          "history",
          `${why} reads the git history, and this pulse builds the functional specs again from scratch: the code it replaces - ` +
            "in the history, and in the build outputs the folder's .gitignore keeps out - is out of reach, so no git command " +
            "that reads or puts back history runs. Write the code from the memento in your prompt.",
        );
      }
    }
  }

  return checkPrograms(command) ?? commandPaths.check(command);
}

function checkPrograms(command: string): CheckResult | undefined {
  // Installs and kills, a simple command at a time; downloads run as programs, on the whole line.
  if (runsDownload(command)) return refusal("install", installReason("it runs a script downloaded from the web"));
  if (KILL_BY_LOOKUP.test(command) || LOOKUP_TO_KILL.test(command)) return refusal("kill", killReason());
  for (const segment of simpleCommands(command)) {
    const why = installIn(segment);
    if (why !== undefined) return refusal("install", installReason(why));
    const setting = systemSettingIn(segment);
    if (setting !== undefined) return refusal("system", machineChangeReason(setting));
    const found = programOf(segment);
    if (
      found !== undefined &&
      (["pkill", "killall", "taskkill"].includes(found.program) || (found.program === "fuser" && found.args.some((arg) => /^-\w*k/.test(arg))))
    ) {
      return refusal("kill", killReason());
    }
  }
  return undefined;
}

/** The paths one command line can reach, following its assignments and changes of folder in order. */
class CommandPaths {
  private readonly fence: CommandFence;
  private readonly paths: Paths;
  private readonly readable: string[];
  private readonly writable: string[];
  private readonly known: Known = new Map();
  private cwd: string | undefined;

  constructor(fence: CommandFence) {
    this.fence = fence;
    this.paths = new Paths(fence.platform ?? (process.platform === "win32" ? "win32" : "posix"));
    this.readable = [...fence.read, ...fence.write, ...(fence.writable ?? []), ...(fence.readable ?? []), ...(this.paths.win ? [] : DEVICES)];
    this.writable = [...fence.write, ...(fence.writable ?? []), ...(this.paths.win ? [] : DEVICES)];
  }

  check(command: string): CheckResult {
    const { code, bodies } = readShell(command);
    this.cwd = this.fence.cwd;
    let at = 0;
    for (const body of [...bodies, { from: code.length, to: code.length }]) {
      for (const segment of code.slice(at, body.from).split(/&&|\|\||[;\n]/)) {
        const refused = this.checkReads(segment) ?? this.checkRelativePaths(segment) ?? this.checkWrites(segment);
        if (refused !== undefined) return refused;
        this.advance(segment);
      }
      // A program's here-document is checked for its paths alone.
      const refused = this.checkReads(code.slice(body.from, body.to));
      if (refused !== undefined) return refused;
      at = body.to;
    }
    return { ok: true };
  }

  private checkReads(text: string): CheckResult | undefined {
    for (const word of pathWords(text, this.paths, this.fence)) {
      const refused = this.outside(word);
      if (refused !== undefined) return refused;
    }
    return undefined;
  }

  private checkRelativePaths(segment: string): CheckResult | undefined {
    const { fence } = this;
    // A folder closed inside the roots is reached by a relative path too: `cat plain/app.plain`.
    if ((fence.closed ?? []).length + (fence.sealed ?? []).length > 0) {
      for (const word of relativeWords(segment)) {
        const refused = this.outside(word);
        if (refused !== undefined && refused.ok === false && (refused.reason.includes("***plain project") || refused.reason.includes("from scratch")))
          return refused;
      }
    }
    return undefined;
  }

  private outside(word: string): CheckResult | undefined {
    const { cwd, fence, paths, known, readable } = this;
    const target = resolveWord(word, cwd, fence, paths, known);
    if (target !== undefined && paths.inside(target, fence.sealed ?? []) && !paths.inside(target, fence.writable ?? [])) {
      return refusal(
        "path",
        `\`${word}\` holds the code this pulse replaces (${target}) - the person's git history, or a build output the folder's .gitignore keeps out - and this pulse builds the functional specs again from scratch: none of it is read. Write the code from the memento in your prompt.`,
      );
    }
    if (target !== undefined && paths.inside(target, fence.closed ?? []) && !paths.inside(target, fence.writable ?? [])) {
      return refusal(
        "path",
        `\`${word}\` is in the ***plain project the code is built from, or turri's own records of it (${target}) - not part of the code: no agent reads or writes them. What you build from is in your prompt.`,
      );
    }
    if (target === undefined || paths.inside(target, readable)) return undefined;
    return refusal(
      "path",
      `\`${word}\` is outside what this command may reach (${target}). ${reach(fence)} Everything you need from outside them is in your prompt.`,
    );
  }

  private checkWrites(segment: string): CheckResult | undefined {
    const { cwd, fence, paths, known, writable } = this;
    for (const word of writeTargets(segment)) {
      if (isCredentialFile(word)) {
        return refusal(
          "credential",
          `${word.split(/[\\/]/).pop()} holds credentials, and they are the person's to provide - never an agent's to write, not even a placeholder. If the software needs one that is missing, say so and name the variable.`,
        );
      }
      const target = resolveWord(word, cwd, fence, paths, known);
      if (target !== undefined && paths.inside(target, fence.readOnly ?? [])) {
        return refusal(
          "path",
          `\`${word}\` is in the person's own git repository (${target}): it is read, never written. turri keeps the history of your work itself.`,
        );
      }
      if (target !== undefined && !paths.inside(target, writable)) {
        return refusal("path", `\`${word}\` is outside what this command may write (${target}). ${reach(fence)}`);
      }
    }
    return undefined;
  }

  // A cd the line cannot tell - `cd "$(mktemp -d)"` - leaves the folder unknown: what is named from it is told
  // apart at run time, by the sandbox.
  private advance(segment: string): void {
    const { cwd, fence, paths, known } = this;
    for (const [name, value] of assignments(segment) ?? []) known.set(name, expanded(value, fence, known));
    const cd = programOf(segment);
    if (cd?.program === "cd") {
      const [to, ...more] = cd.args.filter((arg) => !/^-[LPe@]+$/.test(arg));
      this.cwd = more.length > 0 || to === "-" ? undefined : to === undefined ? fence.home : resolveWord(to, cwd, fence, paths, known);
    }
  }
}

function installReason(why: string): string {
  return (
    `This installs software outside the project - ${why}. The machine is the person's: what it lacks - a toolchain, a ` +
    "system library, a tool - is theirs to install. The project's own dependencies are yours: declare them in its " +
    "manifest and install them into the project (npm install, pip into its venv, mvn, gradle, cargo, go mod). If the " +
    "project cannot be built without something the machine lacks, say what is missing - with report_environment_error, if you have it."
  );
}

function killReason(): string {
  return (
    "This kills processes your pulse did not start - by name, or by what holds a port - and those may be the person's " +
    "or another agent's. Kill only what you started, by its process id (`$!`) or its job (`%1`). A port something else " +
    "holds is not yours: use another port."
  );
}
