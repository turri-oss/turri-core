{{!-- Told with an agent's own run when it is going round in circles. `stop`: the second time - its turn ends. --}}
{{#if stop}}
You are still going round in circles, so your turn ends here. Change nothing more now: a debugger will look at
the failure with fresh eyes, and you will be given what it finds.
{{else}}
You are going round in circles: the code is back exactly as it was at an earlier failing run, or the tests have
failed the same way run after run.
{{/if}}
