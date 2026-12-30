{{!-- What the sentinel is told of one finished pulse: how it ended (`succeeded` - `notPassed`: what it built did not
pass - `stopped`, or failed), the chats it was `asked` for in and the person is `focused` on, its report or error
(`outcome`), what the ledger has of it (`view`) or its ***plain `diff`, its `log`, and - `landed` - what runs of it
(`launch`, sentinel/brief-launch). `reaction`: what the chat would have been told to do about a pulse that went wrong. --}}
Pulse {{id}} - {{pulse}} - {{#if succeeded}}{{#if notPassed}}ran to its end, and what it built did not pass{{else}}finished, and landed what it built{{/if}}{{else}}{{#if stopped}}was stopped{{else}}failed{{/if}}{{/if}}, after {{duration}}.
{{#if hasAsked}}
It was asked for in the chat "{{asked}}".
{{/if}}
{{#if hasFocused}}
The person is in the chat "{{focused}}": a notice goes there.
{{/if}}

{{outcome}}
{{#if hasView}}

What the ledger has of it:
{{view}}
{{else}}
{{#if hasDiff}}

Its ***plain diff:
{{diff}}
{{/if}}
{{/if}}
{{#if hasLog}}

Its log: {{log}}
{{/if}}
{{#if landed}}

{{launch}}
{{/if}}
{{#if specConflict}}

It stopped on two functional specs that contradict each other: turri has put that to the person itself. Notify no one about it.
{{else}}
{{#if wentWrong}}

It went wrong: find out why. A testing script, or where the config says the scripts are, is yours to fix - then resume
the module, and tell the person what you changed. Anything else, notify the person. What the chat would have been told
to do about it - each step of it that is not a fix to the tooling is a task for a notice's action, not yours, and an
install is never anyone's but the person's:
{{reaction}}
{{/if}}
{{/if}}

When you are done with it, call conclude for {{id}} - whether all is well or not.
