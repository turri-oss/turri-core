{{!-- What the sentinel is told of a host's check: the functional specs of `module` to test (`one`, or `count` of them),
each in `specs` with what it says and its scenarios; the chat the person is `focused` on; what is launched of the module
- at its `commit`, and what `runs`, or that its last launch `failed` (`failedId`, `why` when its agent said). --}}
Check {{id}}: the person asked you to check {{#if one}}a functional spec{{else}}{{count}} functional specs{{/if}} of {{module}}, in what is launched of it.
{{#if hasFocused}}
The person is in the chat "{{focused}}": a notice goes there.
{{/if}}

What is launched of {{module}} holds its code and that of every module its requires chain builds on{{#if hasCommit}}, at its commit {{commit}}{{/if}} - a commit that landed whole, never what a pulse is writing now.{{#if failed}}{{else}} What runs now:{{/if}}
{{#if failed}}
Its last launch, {{failedId}}, did not come up: {{#if saidWhy}}{{why}}{{else}}the launch agent did not say why{{/if}}
That is what you find out about: the launch did not come up. Test nothing in its place.
{{else}}
{{runs}}
{{/if}}
{{> sentinel/launched-only}}

Test these functional specs of {{module}} - only these, not its others, though they run too:
{{#if hasSpecs}}

{{specs}}
{{/if}}

How far you test each is yours to judge, from what it says and its scenarios. When one does not do what its ***plain says, find out why and notify the person, as for a pulse, naming the check.
When you are done, call conclude for check {{id}} - whether all is well or not.
