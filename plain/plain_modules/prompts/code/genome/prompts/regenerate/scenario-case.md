{{!-- What the conformance agent does with one functional spec's tests, scenario by scenario (cases.ts): `spec` names it,
each kind's scenarios are named by the labels their tests carry. Where the code moved under its unchanged scenarios,
`codeChanged`, and why: its text or a file it links changed (`textChanged`), it was regenerated again
(`regeneratedAgain`), or a concept it uses changed (`conceptChanged`). --}}
- `{{spec}}` ({{text}}):
{{#if anyAdded}}
  - added - write a test for each: {{added}}.
{{/if}}
{{#if anyChanged}}
  - changed - rewrite its tests to the scenario as it reads now: {{changed}}.
{{/if}}
{{#if anyRewritten}}
  - written anew - delete every test labelled with it, then write its tests again from the scenario: {{rewritten}}.
{{/if}}
{{#if anyRemoved}}
  - removed - delete every test labelled with it, and its label, and nothing else: {{removed}}.
{{/if}}
{{#if anyUnchanged}}
{{#if codeChanged}}
  - unchanged, but its code changed - {{#if textChanged}}its text, or a file it links, changed{{/if}}{{#if regeneratedAgain}}it was regenerated again{{/if}}{{#if conceptChanged}}a concept it uses changed{{/if}} - run their tests on the new code: {{unchanged}}.
{{else}}
  - unchanged - leave their tests exactly as they are: {{unchanged}}.
{{/if}}
{{/if}}
