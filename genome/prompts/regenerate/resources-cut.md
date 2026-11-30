{{!-- Where a long linked resource is cut short in a prompt: `whole`, how many characters it is whole. `code`: it is code
that lives outside the codebase, never copied. --}}
... [cut here: {{whole}} characters whole - {{#if code}}code that lives outside your codebase: build on it as the specification says, never copy it{{else}}copy_resource puts the whole file at its code-copy path, to read it there{{/if}}]
