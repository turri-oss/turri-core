{{!-- What the coding agent does, case by case (cases.ts): a flag for each case the job holds, and its functional specs,
named. `freshInPlace`: nothing is built from the memento, and the codebase is the person's application, built
into; `freshFromBase`: nothing is built, and the codebase holds what the base folder had; `fresh`: nothing is built. --}}
{{#if freshInPlace}}
- Nothing is built from the memento yet: the codebase is the person's application, set up already - its
  layout, its dependency manifest, its unit tests. Build on it: add to them in its ways, never set them up anew.
  Then build what follows, with its unit tests.
{{/if}}
{{#if freshFromBase}}
- Nothing is built from the memento yet, and the codebase holds what the base folder had. Where that is a
  project - a layout, a dependency manifest, unit tests - build on it: add to them, never set them up anew. Where it
  is files alone, set the project up around them - its layout, its dependency manifest, and its unit tests where
  {{#if agentTesting}}the project runner discovers them{{else}}the unit testing script runs them{{/if}}. Then build what follows, with its unit tests.
{{/if}}
{{#if fresh}}
- Nothing is built yet: set the project up first - its layout, its dependency manifest, and its unit tests
  {{#if agentTesting}}where the project runner discovers them{{else}}where the unit testing script runs them{{/if}} - then build what follows, with its unit tests.
{{/if}}
{{#if adds}}
- New - build each, and write its unit tests: {{added}}.
{{/if}}
{{#if patches}}
- Changed - its text, or a concept it uses: {{patched}}.
  Its code and unit tests exist: change them to match what it says now. Do not build it again from scratch.
{{/if}}
{{#if again}}
- Regenerated again - its code and unit tests are built, and are to be regenerated again: {{regenerated}}.
  Take its implementation out and build it anew from the memento - made better, and doing exactly what
  the memento says now. Its text being unchanged, or the old code already doing what it says, is no reason
  to keep it: the person asked for it to be built again, and work that leaves it as it was has not done that.
  Take out what the new code replaces: no second implementation beside the old one, nothing of the old left
  unused. What the rest of the code uses from it keeps working. Write its unit tests anew too, to test what the
  memento says.
{{/if}}
{{#if deletes}}
- Taken out - remove its code, and the unit tests only it had, where nothing that remains needs them: {{deleted}}.
{{/if}}
{{#if mechanical}}
- No functional spec is touched: the change is to implementation reqs, or definitions no functional spec uses.
  Adapt the code to it. Write no new tests. An existing test may change only mechanically - an import, a
  fixture, its setup - never what it asserts. Every test must still pass.
{{/if}}
