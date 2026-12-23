{{!-- What the chat the person is in is told when the sentinel is done with a pulse or a check: it did not do it
(`unchecked`), or it `holds` or is `wrong`, with its `summary` and how the person tries it (`tryIt`, as its launch said
it). `tell`: the chat is to tell the person - a front end that shows the conclusion itself has it for when they ask. --}}
{{#if unchecked}}
The sentinel did not do {{> sentinel/conclusion-about}} ({{id}}).
{{summary}}
{{#if tell}}

Tell the person, in a line, that it was not checked and why. Do nothing else about it.
{{/if}}
{{else}}
The sentinel is done with {{> sentinel/conclusion-about}} ({{id}}): {{#if holds}}it holds{{else}}something is wrong{{/if}}.
{{summary}}
{{#if hasTryIt}}

How the person tries it themselves, as its launch said it: {{tryIt}}
{{/if}}
{{#if tell}}

{{#if holds}}
Tell the person, in a line, that the sentinel checked it and it holds - and what it checked{{#if hasTryIt}} - and how they try it themselves, in a line or two, from what its launch said{{/if}}. Do nothing else about it.
{{else}}
Tell the person, in a line, that the sentinel found something wrong, and that its notice in this chat says what and what can be done{{#if hasTryIt}} - and how they try it themselves, in a line or two, from what its launch said{{/if}}. Do nothing else about it until they answer the notice.
{{/if}}
{{else}}
{{#if wrong}}

Its notice in this chat says what is wrong and what can be done; nothing is done about it until the person answers it.
{{/if}}
{{/if}}
{{/if}}
