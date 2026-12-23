{{!-- The coding agent sent back with a failure (`failure`) a debugger has looked at: `diagnosis`, what it found.
`circling`: the agent went round in circles in its own runs, failing `times` times; else the harness's runs failed the
same way `seen` times in a row. --}}
{{failure}}

{{#if circling}}
You went round in circles - it has failed {{times}} times since it last passed, the code back where it had been -
{{else}}
It has failed this same way {{seen}} times in a row,
{{/if}}
so a debugger looked at it with fresh eyes - it read the code, the tests, the build files and the testing script.
This is what it found. Check it against the code, then make the fix it names, rather than another variation on what
you tried before.

{{diagnosis}}
