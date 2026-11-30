{{!-- This machine, for the chat's agent, every turn: the wall under the agents' commands - an OS `sandbox`, or none and
`why` (`fix`: how to give it one) - what the modules need of the machine and what in its testing scripts does not fit
it (`needs`, a line each), and the `toolchains` it has. --}}
<this machine>
The agents' commands run on this machine, with its toolchains, {{#if sandboxed}}behind the command check, {{sandbox}} and the audit{{else}}behind the command check and the audit alone - no OS sandbox: {{why}}{{#if hasFix}} (to give it one: {{fix}}){{/if}}{{/if}}. The testing scripts run here too, unfenced, in the person's environment. Nothing is installed by an agent: what the machine lacks is the person's to install.
{{#if hasNeeds}}
{{needs}}
{{/if}}
</this machine>

{{toolchains}}
