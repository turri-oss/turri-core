{{!-- What the sentinel is told when the codebase of the pulse it was checking was launched again: the launch (`failed`:
it did not come up, `why` when its agent said), the pulse's commit (`builtOn`: what runs is built on its codebase,
`landing`), and what runs now, a line each. --}}
What you were testing was launched again: {{codebase}} at {{short}} ({{id}}{{#if failed}}, which did not come up{{/if}}). It still holds pulse {{job}}'s commit, {{commit}}{{#if builtOn}} - built on {{landing}}, it holds its code{{/if}}.
{{#if failed}}
It did not come up: {{#if saidWhy}}{{why}}{{else}}the launch agent did not say why{{/if}}. That is what you find out about now.
{{else}}
What runs now:
{{runs}}
{{/if}}

{{> sentinel/launched-only}}
Carry on the check where you were. Do again what you were doing as it restarted: what failed then may have failed for that alone.
