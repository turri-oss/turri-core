{{!-- What the chat's agent is told when a background run did not do its work: why, and what is left to it. `output`:
what the run handed back, when it handed back anything. `unit`, `conformance`: the testing script it was writing. --}}
{{skill}}, which you started in the background, {{why}}.

{{#if hasOutput}}
<artifact>
{{output}}
</artifact>

{{/if}}
Tell the person in a line or two what went wrong{{#if unit}}, and that the module's pulses cannot be built until it has a unit testing script.{{else}}{{#if conformance}}, and that the module's conformance tests cannot be written until it has a conformance testing script.{{else}}.{{/if}}{{/if}}
Start it again with cultivate only when you can change what went wrong - the context you pass it, the module it is for; otherwise say what the person can do. Ask the person nothing.
