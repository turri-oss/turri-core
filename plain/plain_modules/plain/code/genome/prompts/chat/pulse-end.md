{{!-- What a chat's agent is told of a pulse it asked for that ended, with the sentinel off: it `succeeded` (its
`report`), was `stopped` (`byPerson`: on request) or failed, with its `error`. `quiet`: a front end showed the person
its end itself. `launching`: it landed under launch-after-pulse, and is being launched as it is told. --}}
{{#if succeeded}}
Pulse {{id}} ({{kind}}) finished after {{duration}}.

{{report}}
{{else}}
{{#if stopped}}
Pulse {{id}} ({{kind}}) was stopped after {{duration}}. {{error}}{{#if byPerson}} The person stopped it; what it was building counts as not built.{{/if}}
{{else}}
Pulse {{id}} ({{kind}}) failed after {{duration}}.

{{error}}
{{/if}}
{{/if}}

{{#if quiet}}
The person is shown this result where they watch the pulses. It needs no announcement in the chat.
{{else}}
{{#if launching}}
It landed, and turri is launching the commit it landed now, in the background (launch-after-pulse): you are told once
that launch ends - where it runs, or why it did not come up. React to this now - the person has not asked, and need
not: say in a line or two what landed and that it is being launched. Offer nothing else for it - do not call launch,
open it, run it or test it, and never say nothing runs - and start no other work, unless guidance for this project
(its AGENTS.md, a skill, what the person said) says to do something besides launching it when a pulse finishes: do
that. When you are told it is launched, do what you were told to do once something is launched.
{{else}}
{{> chat/pulse-end-reaction}}
{{/if}}
{{/if}}
