{{!-- What a part is built on, for a writer. `templates`: the standard library's templates it imports, each under its
`### <name>` heading and followed by a blank line (`anyImported`). `reqs` and `conventions`: the part's own, a `- ` line
each (`anyReqs`, `anyConventions`). --}}
<stack>
{{#if anyImported}}
Built on turri's standard library - what these say the code does is settled already: never write it again.

{{templates}}
{{/if}}
{{#if anyReqs}}
### The part's own implementation reqs
{{reqs}}

{{/if}}
{{#if anyConventions}}
### The part's conventions - settled from its code: every functional spec and scenario follows them, and none decides them again
{{conventions}}
{{/if}}
</stack>
