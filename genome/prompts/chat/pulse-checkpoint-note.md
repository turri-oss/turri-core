{{!-- Sent to the chat's agent (once idle) when a silent 5-minute pulse checkpoint spots a problem (`src/pulse-checkpoint.ts`). --}}
Pulse {{pulse}} ({{id}}) is still running after {{elapsed}}, and a background checkpoint spotted a problem:

{{summary}}
{{#if hasEvidence}}

What shows it:
{{evidence}}
{{/if}}
{{#if hasSuggestion}}

What to look at:
{{suggestion}}
{{/if}}

Bring this up to the person concisely now: explain what is happening in the running pulse and what looks wrong in `***plain` or the testing scripts, and offer to fix it together with them (remembering that a change to `***plain` inside what the pulse regenerates steers it, and a fix to a testing script takes effect on its next run). Do not edit `***plain`, change the testing scripts, or halt the pulse until the person agrees.
