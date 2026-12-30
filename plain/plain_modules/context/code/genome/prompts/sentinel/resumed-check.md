{{!-- What the sentinel is told when the module of the check it was doing was launched again: what runs of it (`hasRuns`:
a launch of `codebase` - `builtOn`: built on the `module` checked), and what runs now, a line each. --}}
What you were testing was launched again: {{#if hasRuns}}{{codebase}} at {{short}}{{#if builtOn}}, built on {{module}} and holding its code{{/if}}{{else}}{{module}}{{/if}}. What runs now:
{{runs}}

{{> sentinel/launched-only}}
Carry on the check where you were. Do again what you were doing as it restarted: what failed then may have failed for that alone.
