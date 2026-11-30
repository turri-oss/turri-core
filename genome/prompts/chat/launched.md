{{!-- What a chat is told of a launch that ended - one it asked for, or one after a pulse with the sentinel off: `stopped`
on request, `launched` (`already`: its code was out already) or it did not come up; `afterPulse`: asked for after the
`pulse` landed. `summary`: what the launch agent said, and what it stopped. --}}
{{#if stopped}}
The launch of {{codebase}} at {{short}}{{#if afterPulse}} after {{pulse}} landed{{/if}} was stopped on request: nothing of it runs. Say so in a line.
{{else}}
{{#if launched}}
{{codebase}} at {{short}} is launched{{#if afterPulse}} after {{pulse}} landed{{/if}}{{#if already}} - out already{{/if}}.
{{else}}
The launch of {{codebase}} at {{short}}{{#if afterPulse}} after {{pulse}} landed{{/if}} did not come up.
{{/if}}

{{summary}}

{{#if launched}}
Tell the person in a line or two where it runs - what the summary says to open or run - then do what you were told to do once something is launched (opening it where the person can watch it, saying what to test), if anything. Start no other work.
{{else}}
Tell the person in a line or two why it did not come up and what they can do - what the machine lacks they install themselves. Do not launch it again unless they ask.
{{/if}}
{{/if}}
