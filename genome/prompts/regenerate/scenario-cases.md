{{!-- What the conformance agent does to the tests, scenario by scenario (cases.ts): `specs`, each functional spec's
scenario-case. `codeChanged`: the code moved under some unchanged scenarios; `rewritten`: some are written anew. --}}
What this job does to the tests, scenario by scenario - each named by the label its tests carry:
{{specs}}
{{#if codeChanged}}
- Where the code changed under unchanged scenarios: their tests were written against the code it replaced. Run them
  against the new code. Those that pass are tests of the new code too - conformance tests are black box - and are
  not rewritten. Fix what fails against its scenario, read with the functional spec's text: what a failing test checks
  that the scenario says stays checked, the test changed only as the new code needs it reached; what it checks that
  the scenario and the specification leave open - a path, a field, a message, a format the old code chose - is the
  new code's choice now: rewrite that check to what the new code does, or take it out. No test may hold the new code
  to what only the old code did.
{{/if}}
{{#if rewritten}}
- Written anew: the person asked for these tests to be written again from scratch - their code did not change.
  Delete every test labelled with the scenario first, and what only those tests used, then write the scenario's
  tests from the scenario and the functional spec's text - never from the old tests, and never copying them back.
  A test that comes out as it was has not been written anew. Helpers the other tests use stay as they are.
{{/if}}
- The tests of every other functional spec stay as they are.
