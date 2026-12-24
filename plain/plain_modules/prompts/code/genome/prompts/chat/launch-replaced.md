{{!-- What the chat that asked for a launch is told when a newer one takes its place: `superseded` as it waited, or
`launched` and stopped for the newer one, or ended; the newer one, `next`, asked for `afterPulse` the `pulse` landed. --}}
The launch of {{codebase}} at {{short}} you asked for ({{id}}) {{#if superseded}}never started{{else}}{{#if launched}}came up, but not for long{{else}}ended{{/if}}{{/if}}: a newer launch of it, {{next}} at {{nextShort}}{{#if afterPulse}} after {{pulse}} landed{{/if}}, takes its place{{#if superseded}}{{else}} and stops what it started{{/if}}.
You are told where that one runs, or why it did not come up, once it ends. Say so in a line, if the person is waiting for it; open nothing and start nothing for it now.
