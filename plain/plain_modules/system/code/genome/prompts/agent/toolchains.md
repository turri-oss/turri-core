{{!-- The toolchains on this machine, for the chat and the skills that choose a stack (stack.ts). `ready`: the languages
it can build now, with their commands - `anyReady` when there is one; `missing`: those it lacks - `anyMissing`. --}}
<toolchains on this machine>
{{#if anyReady}}
It can build and test now: {{ready}}.
{{else}}
It can build none of the standard library's languages now.
{{/if}}
{{#if anyMissing}}
It lacks, to build: {{missing}} - not installed.
{{/if}}
Every frontend stack - React, Vue, Svelte, Angular - is TypeScript, and needs Node and npm.
Choosing a stack, offer only those in a language it can build now, and choose only among them. A stack in a
language it lacks cannot be regenerated here until the person installs its toolchain - nothing is installed for them;
asked for one anyway, say what to install first, and that `turri doctor` checks it.
</toolchains on this machine>
