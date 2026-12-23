{{!-- The launch agent's task. `afterPulse`: launch-after-pulse asked for it, a pulse having landed `title`. `exported`:
what was exported, where (launch-export). Then the guide, with `installs` and `inPlace` (launch-agent-guide), and what else is known: the module whose
codebase it is (`inModule`), what the person said of launching it (`hasGuidance`), what turri's launches of other
modules run now, a line each (`anyOthers`), and the project's notes and skills, whole (`anyNotes`). --}}
{{#if afterPulse}}
A pulse of {{codebase}} just landed: {{title}}. The project launches what every pulse lands: launch it now, whether or not the guidance speaks of launching after a build - what the guidance says is how.
{{else}}
Launch {{codebase}} for the person to try.
{{/if}}

{{exported}}

{{> launch/launch-agent-guide}}
{{#if inModule}}

It is the codebase of module {{module}}.
{{/if}}
{{#if hasGuidance}}

What the person said of how to launch it:
{{guidance}}
{{/if}}
{{#if anyOthers}}

What turri's launches of other modules run now - each its own module's, left running unless it holds what this launch needs:
{{others}}
{{/if}}
{{#if anyNotes}}

The project's notes and skills:
{{notes}}
{{/if}}
