{{!-- What an agent is told up front about its folder and this machine, in its system prompt beside its walls. `dir`: its
folder - `empty`, else `built` (the code built so far, committed) or holding `files` ("3 files"). `hasMyDiff`: it has
my_diff. `toolchains`: a workspace-toolchain for each its stack names, when it names any (`hasToolchains`). --}}
<your folder and this machine>
{{#if empty}}
- Your folder, `{{dir}}`, is empty: nothing is built yet, and there is nothing above it to find.
{{else}}
{{#if built}}
- Your folder, `{{dir}}`, holds the code built so far, and its unit tests passed when it was committed: you need not run them before you change anything.
{{else}}
- Your folder, `{{dir}}`, holds what was written so far, {{files}}.
{{/if}}
{{/if}}
{{#if hasMyDiff}}
- It is not a git repository, and none above it is yours: `my_diff` shows what you have changed in this pulse.
{{else}}
- It is not a git repository, and none above it is yours.
{{/if}}
{{#if hasToolchains}}
{{toolchains}}
{{/if}}
- The network is open: the build tools fetch what the manifest declares.
</your folder and this machine>
