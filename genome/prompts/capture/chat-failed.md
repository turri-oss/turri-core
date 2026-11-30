{{!-- A capture that stopped, for the chat's agent to pass on: `why`. `goesOn`: what it captured is kept, and /capture again goes on. --}}
The capture the person started with /capture stopped: {{why}}
{{#if goesOn}}
Tell the person in a line or two. What it captured before it stopped is kept: /capture again goes on from where it was.
{{else}}
Tell the person in a line or two.
{{/if}}
