{{!-- The testing scripts an agent's work is judged by, at the head of its prompt (`prompt`, the rest of it). `scripts`:
each script whole, in its tag. `one`: one script decides the work. `inPlace`: they run in place, not on a copy.
`buildInto`: the project builds into an existing folder (`build-into:`). `runs`: how each runs (test-scripts-run-unit,
test-scripts-run-conformance), joined with ", ". `tools`: the tools that run them. `staticChecksFailed`: the exit code
that says only the static checks failed. --}}
<testing scripts>
{{scripts}}
</testing scripts>

The harness decides whether your work is done by running {{#if one}}this script{{else}}these scripts{{/if}} itself, {{#if inPlace}}on this machine, in place{{#if buildInto}}, directly in the codebase{{else}}, against the host codebase it merges your code into{{/if}}: {{else}}on this machine, on a fresh copy of your work: {{/if}}{{runs}}. Make the tests pass the way the script runs them.

- **While working, use `bash`** for the individual tools: build, run a focused test, lint and type-check. Formatting is yours: run the project's formatter in write mode on changed files before the final check. Use the command in the script header or output when provided. For example, `prettier --write src/app.ts` or `ruff format app.py`. A failure of `npm test` says nothing about whether `prettier` works: try the formatter itself.
- **For the full check, call {{tools}}.** The testing {{#if one}}script is{{else}}scripts are{{/if}} not in your workspace. Never copy, recreate or adapt {{#if one}}it{{else}}them{{/if}} in the codebase. The harness runs {{#if one}}it{{else}}them{{/if}} outside your sandbox and may use a separate installation. Its result decides whether the work passes. Static checks count as tests do: exit {{staticChecksFailed}} means the tests passed and only the checks did not.

{{prompt}}
