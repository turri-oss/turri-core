{{!-- The testing scripts an agent's work is judged by, at the head of its prompt (`prompt`, the rest of it). `scripts`:
each script whole, in its tag. `one`: one script decides the work. `inPlace`: they run in place, not on a copy.
`buildInto`: the project builds into an existing folder (`build-into:`). `runs`: how each runs (test-scripts-run-unit,
test-scripts-run-conformance), joined with ", ". `tools`: the tools that run them. `staticChecksFailed`: the exit code
that says only the static checks failed. --}}
<testing scripts>
{{scripts}}
</testing scripts>

The harness decides whether your work is done by running {{#if one}}this script{{else}}these scripts{{/if}} itself, {{#if inPlace}}on this machine, in place{{#if buildInto}}, directly in the codebase{{else}}, against the host codebase it merges your code into{{/if}}: {{else}}on this machine, on a fresh copy of your work: {{/if}}{{runs}}. Make the tests pass the way the script runs them.
A testing script may run static checks before its tests - the formatter in check mode, the linter, the type checker, on what it tests: the code for the unit testing script, the tests for the conformance one. They count as the tests do, and exit {{staticChecksFailed}} means the tests passed and only the checks did not. Formatting is yours: run the formatter the script checks with on the files you change, in your shell, before the final run.
{{#if one}}It is{{else}}They are{{/if}} shown so you know what runs your tests - not to be run by you. {{#if one}}It is{{else}}They are{{/if}} not in your workspace, and the path above is the project's, not one you can reach. Never copy, recreate or adapt {{#if one}}it{{else}}them{{/if}} in the codebase, and never write a test runner of your own: call {{tools}}, which run {{#if one}}it{{else}}them{{/if}} exactly as the harness does - that run is the one that counts. Run a single test or file with bash while you work, as you like.
They run in the person's own environment, with this machine's toolchains - the ones your shell has too. A toolchain or system library the script needs and this machine lacks is not yours to install: say what is missing, and the person installs it. What the code needs to be built and run belongs in the code (its dependency manifest), so {{#if inPlace}}it builds where the script puts it{{else}}a fresh copy of it builds{{/if}}.

{{prompt}}
