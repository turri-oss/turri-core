{{!-- What the unit reviewer holds the work to, case by case (cases.ts) - in place of its checks, when the job is
mechanical. --}}
{{#if mechanical}}
This work touches no functional spec - only implementation reqs, or definitions none uses. Review only that
the code keeps to them and still does what it did, and that no test was removed or weakened: an assertion
loosened or taken out, a case dropped, a test skipped or deleted. A test may change mechanically - an import, a
fixture, its setup. Raise no missing test: this work adds no behaviour to test.
{{else}}
What this work does, by functional spec - hold each part to its own:
{{#if adds}}
- New: {{added}} - implemented, and tested as below.
{{/if}}
{{#if patches}}
- Changed: {{patched}} - the code and its tests changed to match it now, not left as they were.
{{/if}}
{{#if again}}
- Regenerated again: {{regenerated}} - its implementation built anew, not kept or patched beside the old one: nothing of what it
  replaced left behind or duplicated, it does what the specification says, what the rest of the code uses from it
  still works, and its unit tests test the specification.
{{/if}}
{{#if deletes}}
- Taken out: {{deleted}} - its code and the tests only it had removed, and nothing else.
{{/if}}
{{/if}}
