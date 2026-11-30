{{!-- What the reviewer reading along found, for the skill's agent - on its next tool result, or as its step's critique.
`findings`: a line each, never none; `one`: there is one, else `count`. --}}
The reviewer reading along behind you found {{#if one}}something{{else}}{{count}} things{{/if}}:
{{findings}}

Fix the specification now, before the next question, and re-queue anything already built from it with regenerate: true. Do not argue with the review and do not write a reply - edit the spec.
