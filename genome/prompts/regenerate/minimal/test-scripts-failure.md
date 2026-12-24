The harness ran the project's {{what}} script, `{{command}}`, and it failed (exit {{exitCode}}).
{{#if missing}}
A required toolchain is not installed on this machine.
{{/if}}
{{#if staticOnly}}
Exit {{exitCode}}: the tests pass, and the script's static checks do not.
{{/if}}
{{output}}
