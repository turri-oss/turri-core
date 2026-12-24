{{!-- What a failed run of a testing script means, for the agent sent back to fix it. `what`: "unit testing" or
"conformance testing". `staticOnly`: the tests passed and only the script's static checks did not. `missing`: a
toolchain the script needs is not on this machine - `needs` names it. Else how to fix it: fix-method's values. --}}
The harness ran the project's {{what}} script, `{{command}}`, and it failed (exit {{exitCode}}).
{{#if staticOnly}}
Exit {{staticChecksFailed}}: the tests pass, and the script's static checks do not. Fix the findings below without suppressing them or changing the checks.
{{/if}}

{{output}}

{{#if missing}}
It could not run: {{needs}} is not installed on this machine, where the testing scripts run. That is the person's to install, not yours: do not work around it, and do not change the code or the tests for it. Call report_environment_error with exactly what is missing.
{{else}}
{{#if staticOnly}}
For formatting, run the formatter itself with `bash` on the named files. Use the suggested command if given, even if another command failed earlier. Let the formatter make the edits rather than approximating them with search and replace. Fix lint, type and complexity findings in the affected files. Then call {{runTool}} to verify.
{{else}}
{{> regenerate/fix-method}}
{{/if}}
{{/if}}
