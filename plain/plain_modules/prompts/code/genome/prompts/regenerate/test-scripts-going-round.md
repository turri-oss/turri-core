{{!-- Told with an agent's own run when it is going round in circles. `stop`: the second time - its turn ends. --}}
{{#if stop}}
You are still going round in circles, so your turn ends here. Change nothing more now: a debugger will look at
the failure with fresh eyes, and you will be given what it finds.
{{else}}
You are going round in circles: the code is back exactly as it was at an earlier failing run, or the tests have
failed the same way run after run. Another variation on what you have tried will not fix it. Stop editing and
find the cause first: read the code under test where the failure points - how it calls what the test replaces,
with which arguments - and the test, line by line, against it. Then make the one change that the cause calls for.
{{/if}}
