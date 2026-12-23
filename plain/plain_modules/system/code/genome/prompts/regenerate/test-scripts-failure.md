{{!-- What a failed run of a testing script means, for the agent sent back to fix it. `what`: "unit testing" or
"conformance testing". `staticOnly`: the tests passed and only the script's static checks did not. `missing`: a
toolchain the script needs is not on this machine - `needs` names it. Else how to fix it: fix-method's values. --}}
The harness ran the project's {{what}} script, `{{command}}`, and it failed (exit {{exitCode}}).
{{#if staticOnly}}
Exit {{staticChecksFailed}}: the tests pass, and the script's static checks - the formatter, the linter, the type checker - do not. Fix each finding at its cause; never silence one (a type-ignore or lint-disable comment, a rule turned off in the checker's configuration). A formatting finding goes by running the formatter.
{{/if}}

{{output}}

{{#if missing}}
It could not run: {{needs}} is not installed on this machine, where the testing scripts run. That is the person's to install, not yours: do not work around it, and do not change the code or the tests for it. Call report_environment_error with exactly what is missing.
{{else}}
{{> regenerate/fix-method}}
{{/if}}
