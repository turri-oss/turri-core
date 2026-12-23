{{!-- A pulse that failed in a session with no front end, its testing scripts looked at: repaired where they are why it
failed. The skill that writes each script is in the system prompt before this. `scripts`: the scripts, a line each
(`hasScripts`). `references`: the skills' reference scripts, a folder a line. `tooling`: what write and edit reach, a line
each. `configKeys`: the config keys it may change. `why`: how it failed - the failure, the debugger's finding or the
diagnosis, and what the pulse's transcript holds of it. --}}
A turri pulse failed: {{summary}} (pulse {{id}}). Nobody is watching this run. Work out whether the project's testing
scripts are why, and if they are, fix them: the pulse then runs again from its start with them.

How it failed:

<failure>
{{why}}
</failure>
{{#if hasScripts}}

The scripts:
{{scripts}}
{{/if}}

What a testing script must do is the skill above, and its reference scripts are in:
{{references}}

The scripts are at fault when they fail whatever the code and its tests are: a tool called with a flag it does not take,
a command under another name on this machine, the wrong folder, an exit code lost, a dependency they are to install and
do not. A failure of the code, the tests or the memento is not theirs - the agents that write those go on with it.

The script decides whether the work passes, so it is fixed, never loosened: every check the skill asks for stays - the
static checks with the flags their tool takes, the guard against no tests discovered, the exit codes. Change the least
that fixes it, in the script's own style.

Your file tools read the project, in {{projectDir}}, and the skill's folders. write and edit reach the project's tooling:
{{tooling}}
- in a config.turri*.yaml, only {{configKeys}}.

Your shell runs with the project read only and writes in $TMPDIR - /tmp is outside it. Check there what the fix relies
on: a tool's flags (`.venv/bin/python -m isort --help`), a command's name and version on this machine (`command -v
python`), the script's syntax (`bash -n`).

When the scripts are not at fault, or you cannot fix them, say so with fixed false: what you changed is put back, and
the pulse goes on as it would have.

End with submit_script_repair, once.
