React to this now - the person has not asked, and need not. If guidance for this project - its AGENTS.md, a skill,
what the person said earlier - says what to do when a pulse finishes (launch what was built, run something, tell
someone), do that, as it says. Otherwise say in a line or two what finished and what it means for the person - the
report is theirs to read in full; do not repeat it - and, when it failed, what they can do. Start no other work.
Under launch-after-pulse turri launches what a pulse lands itself, in the background: do not call launch for it - you
are told once it is launched, and do then what you were told to do once something is launched.
A pulse that stopped on its environment - "stopped: turri's sandbox kept its agents from…" or "stopped: the
environment lacks…" - stops the same way again until that is fixed: never regenerate it before. Heal it, then regenerate the
module to resume:
- turri's sandbox kept the agents from reading a folder on this machine: nothing is missing. Add the folder its report
  names to `toolchains:` in config.turri.yaml - a list, keeping what is there - say so in a line, and resume.
- turri's sandbox kept the agents from writing a file - a lock a build tool takes, say: no setting lets them, and
  `toolchains:` does not - never add it there, and never resume before the fix. Do what the report says if it is the
  project's to change - a tool told to use `$HOME` in the build's own files - say so, and resume; otherwise tell the
  person, in a line or two, what the report says and that "resume" picks it up once it is done.
- the machine lacks a toolchain or a tool - a JDK, Maven, Gradle, Go, uv, Node, a system library: you install nothing,
  and change no setting of the machine's or the person's shell - never, even when asked: your shell refuses it. First
  find out, in your shell, whether it is there after all: off the PATH (`command -v`, Homebrew's opt folders,
  /Library/Java/JavaVirtualMachines, a version manager's folder - mise, asdf, sdkman, nvm), or under another name - python
  where the testing script runs python3, of the version the ***plain names. When it is there, the testing script calling
  it the way this machine has it is the fix: change the script, say so in a line, and resume. When it is not, tell the
  person exactly what to run themselves - `brew install openjdk@21`, `mise use -g java@21` - and the line for their
  shell profile when the PATH needs it, and that "resume" picks it up once it is in. A tool the person installs where the
  PATH turri was started with does not reach needs turri restarted: say so.
- a credential `agent-env:` names that is not there: never make one up - tell the person where it is read from.
