{{!-- What the conformance agent does, case by case (cases.ts) - scenario by scenario, `byScenario`, when the job has
them: then `scenarios` is scenario-cases. Else a flag for each case the job holds, and its functional specs, named. --}}
{{#if fresh}}
- There are no conformance tests yet: set the tests folder up first - the tests' own build and layout, so the
  {{#if agentTesting}}project runner discovers the entire suite{{else}}conformance testing script, which brings the tests together with the code, runs them{{/if}} - then write what follows.
{{/if}}
{{#if byScenario}}
{{scenarios}}
{{else}}
{{#if adds}}
- New - write a test for each of its scenarios: {{added}}.
{{/if}}
{{#if patches}}
- Changed - its text, its scenarios, or a concept it uses: {{patched}}.
  Its conformance tests exist: bring them in line with its scenarios as they are now - a test for each, a
  scenario taken out losing its tests. The tests of everything else stay as they are.
{{/if}}
{{#if again}}
- Regenerated again - its code was built anew, and its conformance tests were written against the code it replaced: {{regenerated}}.
  Its text did not change, but the code did. Run its tests against the new code. Those that pass are tests of the
  new code too - conformance tests are black box - and are not rewritten. Fix what fails against the
  memento: what a failing test checks that the memento says stays checked, the test changed only as
  the new code needs it reached; what it checks that the memento leaves open - a path, a field, a message,
  a format the old code chose and the memento never names - is the new code's choice now: rewrite that
  check to what the new code does, or take it out. No test may hold the new code to what only the old code did.
  The tests of everything else stay as they are.
{{/if}}
{{#if deletes}}
- Taken out, or its scenarios all taken out - remove its conformance tests: {{deleted}}.
{{/if}}
{{#if mechanical}}
- No functional spec is touched: the change is to the test reqs, or to definitions or implementation reqs alone.
  Adapt the existing tests to it. Write no new tests. A test may change only mechanically - how it is built,
  started or reaches the software - never what it asserts. Every test must still pass.
{{/if}}
{{/if}}
