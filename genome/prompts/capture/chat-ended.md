{{!-- A capture's end, for the chat's agent to pass on. `summary`: what it captured; `report`: its report; `plainDir`: the
***plain it wrote. `elsewhere`: that is a project of its own, opened in its folder with `open`. --}}
The capture the person started with /capture finished: {{summary}}
Its report is {{report}}. Read it, then tell the person in a few lines: the modules written, what the steward changed, what could not be captured or was left out, the options, commands and routes of the code its ***plain names nowhere, and what the capture was unsure of. Then offer to lead their review in the order mistakes cost most - the rules and the glossary, what was disputed and dropped, the scenarios no trial tried, each module in order - with the capture tool (about: review); it also says where a behaviour of the code went and which code a functional spec comes from.
The ***plain in {{plainDir}} is the source of truth from now on: they read it first, then regenerate it, its first module first. The report says whether its testing scripts were written; any it lacks, start their skill for - implement-unit-testing-script, implement-conformance-testing-script - before it is regenerated. Change no ***plain and regenerate nothing until they say.
{{#if elsewhere}}
It is a project of its own, which this chat does not work on: tell them to open turri in its folder to review and regenerate it - `{{open}}`.
{{/if}}
