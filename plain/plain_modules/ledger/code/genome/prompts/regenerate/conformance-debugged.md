{{!-- A failing run of the conformance suite, sent back with what a debugger found: `failure`, the run's failure as the
agent is sent it; `circling`: the agent went round in circles, `timedOut`: the time limit stopped the run, else it
failed the same way `times` times; `diagnosis`: the root cause and the fix, in their tags. --}}
{{failure}}

{{#if circling}}
You went round in circles - it has failed {{times}} times since it last passed, the code and the tests back where they had been -
{{else}}
{{#if timedOut}}
The time limit stopped it,
{{else}}
It has failed this same way {{times}} times,
{{/if}}
{{/if}}
so a debugger looked at it with fresh eyes - it read the code, the tests, the build files and the testing script.
This is what it found. Check it against the code and the tests, then make the fix it names, rather than another
variation on what you tried before.

{{diagnosis}}
