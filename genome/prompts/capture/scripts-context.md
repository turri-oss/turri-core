{{!-- What a testing-script skill is told when capture runs it for a part: the module it is for and its config
(`configModule`: built with `configFile` over `baseConfig`), where the project came from (`root`), the stack its
***plain names (`hasStack`), and `background`, how a background run ends. --}}
It is for {{module}}.plain{{#if configModule}}, built with {{configFile}} over {{baseConfig}}{{/if}}.

This project was captured just now from the codebase at {{root}}, which the code regenerated from its ***plain replaces. Its ***plain says what the code is built on{{#if hasStack}} - {{stack}}{{/if}}; the original's manifests in that folder show the tools it used, where the ***plain leaves one open.

{{background}}

{{> capture/plan-note}}

In your final reply, give one short sentence for the capture trace: name the runner you wrote and what it checks, or the concrete reason you could not write it.
