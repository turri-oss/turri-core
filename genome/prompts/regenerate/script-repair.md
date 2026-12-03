{{!-- The repair of a testing script a pulse stopped on, in a session with no front end. The skill that writes the script
is in the system prompt before this. `scripts`: the script or scripts at fault, a line each (`hasScripts`). `references`:
the skills' reference scripts, a folder a line. `tooling`: what write and edit reach, a line each. `configKeys`: the config
keys it may change. `why`: what is wrong and what to fix - the diagnosis, or the debugger's finding, with the failing run. --}}
A turri pulse stopped on the project's testing script: {{summary}} (pulse {{id}}). Fix the script, and the pulse runs
again with it.

What is wrong, and what to fix:

<finding>
{{why}}
</finding>
{{#if hasScripts}}

The script:
{{scripts}}
{{/if}}

What a testing script must do is the skill above, and its reference scripts are in:
{{references}}

The script decides whether the work passes, so it is fixed, never loosened: every check the skill asks for stays - the
static checks with the flags their tool takes, the guard against no tests discovered, the exit codes. Change the least
that fixes it, in the script's own style.

Your file tools read the project, in {{projectDir}}, and the skill's folders. write and edit reach the project's tooling:
{{tooling}}
- in a config.turri*.yaml, only {{configKeys}}.

Your shell runs with the project read only and writes in $TMPDIR - /tmp is outside it. Check there what the fix relies
on: a tool's flags (`.venv/bin/python -m isort --help`), a command's name and version on this machine (`command -v
python`), the script's syntax (`bash -n`).

When the fault is not the script's after all, or you cannot fix it, say so with fixed false: what you changed is put
back, and the pulse stays stopped.

End with submit_script_repair, once.
