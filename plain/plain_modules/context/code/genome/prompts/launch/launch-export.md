{{!-- What was exported for a launch, in a line or three: `module`'s code at commit `short` in `dir`. `fromBelow`: the
module on top, `top`, has nothing built, and this is the one below it. `unfinished`: a pulse is writing in `buildDir`.
`inPlace`: a build-into folder, launched where it is built - `dir` is that folder, nothing exported. --}}
{{#if inPlace}}
{{module}}'s code is built in {{dir}}, and launched there, where it is: its last commit is {{short}} ({{when}}: {{subject}}).
{{else}}
{{module}}'s code at commit {{short}} ({{when}}: {{subject}}) is in {{dir}}.
{{/if}}
{{#if fromBelow}}
{{top}}, the module on top, has nothing built yet - this is {{module}}, the module below it.
{{/if}}
{{#if unfinished}}
{{#if inPlace}}
Not all of what is in {{dir}} is committed: a pulse at work on it, or changes of the person's - it is launched as it is.
{{else}}
A pulse is at work on the module right now: what it has written so far is not finished, and is left out of {{dir}} - {{buildDir}} holds it, so take the code from {{dir}}, never from there.
{{/if}}
{{/if}}
