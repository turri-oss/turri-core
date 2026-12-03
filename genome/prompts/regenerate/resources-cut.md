{{!-- Where a long linked resource is cut short in a prompt: `whole`, how many characters it is whole; `at`, where the
agent reads it whole, read only (resources.ts specFolderOf). `code`: it is code that lives outside the codebase, never
copied. --}}
... [cut here: {{whole}} characters whole - the rest is in {{at}}, read only: when what you need is not above, read or grep it there{{#if code}}. It is code that lives outside your codebase: build on it as the specification says, never copy it{{/if}}]
