{{!-- A step of a skill, for the agent that runs it. `context`: what the person has already said, carried in from the
conversation - the first step's alone, `hasContext`. `instructions`: the step's own, from its SKILL.md - none,
`hasInstructions` false. `dir`: the skill's folder; `sibling`: where a skill beside it is. `gate`: a review checks the
step, against the artifact at `artifact`. --}}
You are executing step '{{step}}' of the skill '{{skill}}'.
{{#if hasContext}}
<what the user has already said>
{{context}}
</what the user has already said>

Take this as given. Do not ask again for anything it already answers; confirm it in one line and move to what is still unknown.

{{/if}}
{{#if hasInstructions}}
{{instructions}}
{{/if}}
This skill's own files are in {{dir}}: a path its steps name, such as references/<file>.md, is there. A skill it says to follow is beside it, in {{sibling}} - read it and follow it.
{{#if gate}}
When you are done, call write_artifact with path "{{artifact}}" holding the record the review will be checked against.
{{/if}}
