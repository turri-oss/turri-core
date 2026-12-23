{{!-- How long a run took against its time limit, in a line, for whoever judges it or works out its cause. `timedOut`:
the limit stopped it. `timed`: how long it ran is known - `elapsed`. --}}
{{#if timedOut}}
The time limit stopped this run: it had run {{elapsed}} of the {{limit}} a test run may take, and had not finished.
{{else}}
This run ended on its own - exit {{exitCode}}, {{#if timed}}after {{elapsed}} of the {{limit}} a test run may take{{else}}well within the {{limit}} a test run may take{{/if}}. The time limit did not stop it and played no part in how it ended.
{{/if}}
