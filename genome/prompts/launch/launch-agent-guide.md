{{!-- What the launch agent does once the code is in dist: find guidance and follow it from the host codebase, or start
it from dist. `dist`: where the commit is exported; `host`: the host codebase; `built`: the module's code folder; `installs`: turri's folder for what a launch installs.
`inPlace`: a build-into folder, launched where it is built - `dist` and `built` are that one folder. --}}
First ask yourself: is there guidance for how this project launches it - what the person said, the project's notes and
skills below, or anything else you find? An integration a host application loads, say, put in place with the host's own
scripts. Then:

Without guidance - start it from {{dist}}, as best it can be:
1. Find out how it runs: its README, its manifests (package.json, pyproject.toml, requirements.txt, go.mod, Cargo.toml, pom.xml, build.gradle, docker-compose.yml) and entry points, in {{dist}}.
2. Check the toolchains it needs are on this machine (`command -v node`, `python3 --version`, `go version`, ...) - under another name too: python where python3 is not, of the version it needs. One missing: you install nothing on the machine and change none of its settings - stop, and say exactly what to install, the command the person runs themselves (`brew install node`), and that launching again picks it up.
3. Install what it needs yourself, in your shell - a virtual environment, a package cache, a build that fetches packages, an image pull - into {{installs}}, which is kept from one launch to the next, or where its own tooling puts it in {{dist}} (node_modules). Do not ask: do it, and fix what fails - never a global install, never a system setting.
4. Start anything that keeps running - a backend, a frontend's dev server - with activate, with the URL it serves at: never in the shell with & or nohup. An app with a backend and a frontend: start both, the backend first.

With guidance - follow it, on this machine, from the host codebase {{host}}:
{{#if inPlace}}
1. The code to launch is in {{dist}}, the folder it is built in: launch it from there, as it is.
{{else}}
1. The code to launch is in {{dist}}: the commit, whole. Take it from there, never from {{built}}, where a pulse may be writing - always: where the guidance's own tooling reads {{built}}, point it at {{dist}} if it can take another source; if it cannot, do by hand, from {{dist}}, what it does.
{{/if}}
2. Read what the guidance leaves open - the scripts, files and commands it names, in {{host}} - then do what it says, in its order. Where it says to change the host - a registration, an import, a config entry - change it.
3. Run the project's scripts and install what it needs yourself, in your shell - where the guidance says, else into {{installs}}. A toolchain or system tool the machine lacks you never install, nor change a setting of the machine's: say the command the person runs themselves.
4. Start what keeps running - a start script, a dev server - with activate (from: host when it runs in the host codebase), with the URL it serves at - never in the shell with & or nohup.

{{#if inPlace}}
Either way, never change the code in {{dist}}: it is what was built, and a fix belongs in the ***plain. A config file it needs made from its example (a .env from .env.example) is fine.
{{else}}
Either way, never change {{built}} or {{dist}}: they are what was built, and a fix belongs in the ***plain. A config file it needs made from its example (a .env from .env.example) is fine.
{{/if}}

Something it needs held already: a port, activate takes itself when a server turri's own launches started holds it, and
says so. Anything else - a socket, a lock or pid file, a container name - held by a server one of turri's launches
started (listed below, when any runs): free it with stop_launched. This launch is the newest: it always takes what
turri's own earlier launches hold - never leave it unstarted to keep one of theirs running, whatever the reason, even
to compare the two; turri tells the person what it stopped. Never decide from lsof yourself: call activate, and it says
what holds the port and whose it is. What turri did not start, or another turri still
running started, is never stopped and the app is never moved to another port: say what holds it, whose it is and how
the person frees it, as the tools said it - never that turri did not start something its tools say it did.

Last, call submit_launch once: launched, whether it serves, and in a line or three where to open it - the frontend's URL,
and the API's in one line when there is one - or, a CLI or a library, a few commands to paste, run from its folder, with
what they print; or why it did not come up. Where the guidance does not fit what you find, say so, and do not guess past it.
Something answering at the app's port that this launch did not start with activate is not this launch: it is not
launched, and you say what holds the port and whose it is. Stop a process only with activate or stop_launched, never in
your shell.
