{{!-- What the conformance test reviewer holds the tests to (cases.ts): scenario by scenario, `byScenario` - each kind
named by the labels its tests carry - or, when the job is mechanical, in place of its checks. --}}
{{#if mechanical}}
This work touches no functional spec - only the test reqs, or definitions or implementation reqs alone. Review
only that the tests follow them, and that no test was removed or weakened: an assertion loosened or taken out, a
case dropped, a test skipped or deleted. A test may change mechanically. Raise no missing test.
{{else}}
{{#if byScenario}}
What this job does to the tests, scenario by scenario - hold it to that:
{{#if anyRewritten}}
- Written anew, as the person asked - their old tests deleted and written again from the scenario, none left as it was: {{rewritten}}.
{{/if}}
{{#if anyKept}}
- Unchanged - their tests come out exactly as they were, not rewritten or reworded: {{kept}}.
{{/if}}
{{#if anyRerun}}
- Unchanged, the code changed under them - a test changed only where it failed on the new code, and only to what its scenario says: {{rerun}}.
{{/if}}
{{#if anyRemoved}}
- Removed - no test labelled with them is left: {{removed}}.
{{/if}}

{{/if}}
{{/if}}
