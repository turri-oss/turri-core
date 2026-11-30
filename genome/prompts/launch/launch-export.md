{{!-- What was exported for a launch, in a line or three: `module`'s code at commit `short` in `dir`. `fromBelow`: the
module on top, `top`, has nothing built, and this is the one below it. `unfinished`: a pulse is writing in `buildDir`. --}}
{{module}}'s code at commit {{short}} ({{when}}: {{subject}}) is in {{dir}}.
{{#if fromBelow}}
{{top}}, the module on top, has nothing built yet - this is {{module}}, the module below it.
{{/if}}
{{#if unfinished}}
A pulse is at work on the module right now: what it has written so far is not finished, and is left out of {{dir}} - {{buildDir}} holds it, so take the code from {{dir}}, never from there.
{{/if}}
