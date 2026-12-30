{{!-- What runs for a pulse that landed, as the sentinel is told it - one of: launch-after-pulse is `off`; `noCommit`
turri knows it landed; its launch was `notAsked`, `why`; the person `stopped` it; or it was `launched`, as `launchId` of
`codebase` (`builtOn`: a codebase built on the pulse's `module`; `later`: the pulses after it that it holds too), which
`failed` (`why`, when its agent said) or `runs`. `laterSpecs`: what a later pulse changed again, its check's to test. --}}
{{#if off}}
{{#if hasCommit}}Its commit is {{commit}}. {{/if}}launch-after-pulse is off: nothing was launched, and you test nothing running - check the pulse alone.
{{/if}}
{{#if noCommit}}
Nothing was launched for it: turri has no commit it landed - check the pulse alone.
{{/if}}
{{#if notAsked}}
Its commit is {{commit}}. Its launch could not be asked for: {{why}}
That is what you find out about: the launch did not come up.
{{/if}}
{{#if stopped}}
Its commit is {{commit}}. The person stopped its launch: nothing of it runs - check the pulse alone.
{{/if}}
{{#if launched}}
Its commit is {{commit}}. It was launched in the background (launch-after-pulse): what runs is {{codebase}} at {{short}} ({{launchId}}), which holds it{{#if builtOn}} - {{codebase}} is built on {{module}}, and holds its code{{/if}}{{#if hasLater}} and the pulses that landed after it - {{later}}{{/if}}.
{{#if failed}}
That launch did not come up: {{#if saidWhy}}{{why}}{{else}}the launch agent did not say why{{/if}}
That is what you find out about: the launch did not come up. Test nothing in its place.
{{else}}
What runs now:
{{runs}}
{{/if}}
{{/if}}
{{> sentinel/launched-only}}
{{#if testsChanges}}
{{#if hasLaterSpecs}}
Test what this pulse changed - but not {{laterSpecs}}: a later pulse changed {{#if oneLater}}it{{else}}them{{/if}} again, and its check tests {{#if oneLater}}it{{else}}them{{/if}}.
{{else}}
Test what this pulse changed.
{{/if}}
{{/if}}
