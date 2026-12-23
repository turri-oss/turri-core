{{!-- How the coding agent checks its own work, a step a line, by the tools it has: joined into self-check. --}}
{{#if canItFail}}
for each behaviour you built, check with can_it_fail that a test fails when it breaks
{{/if}}
{{#if startService}}
where you built a server, start it with start_service and try what you built with curl, as a client would
{{/if}}
{{#if myDiff}}
read my_diff: every part of the change in it, and nothing else
{{/if}}
