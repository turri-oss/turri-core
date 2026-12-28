Implement the <memento change> in `{{module}}`. The memento defines the required behaviour, interfaces and constraints.
Keep everything outside the change working. Choose your own approach.
{{#if empty}}
Nothing is built yet: the working directory is empty{{#if future}}{{else}}, and the change is the whole memento{{/if}}.
{{/if}}
{{#if fromBase}}
Nothing is built from the memento yet: the working directory holds what the base folder had.
{{/if}}
{{#if base}}
{{> regenerate/base-folder-rules}}
{{/if}}
{{#if buildInto}}
{{> regenerate/build-into-rules}}
{{/if}}
{{#if future}}
<future> is context only. Build nothing of it now.
{{/if}}
{{#if writesTests}}
Include meaningful unit tests. Scenarios describe observable behaviour; conformance tests are a separate job.
{{/if}}
Linked resources are part of the memento. `whole` names the complete read-only file, even when the preview is cut.
Use `in-codebase` files in place. If needed at runtime, copy data byte for byte to its `code-copy` path.
Resources marked `kind="code"` describe external interfaces and are not to be copied.

{{memento}}

{{#if byCase}}
{{cases}}
{{else}}
Implement what the change adds. Update what it changes. Remove what it removes.
{{/if}}

{{#if agentTesting}}{{else}}The harness independently runs the project's unit tests and static checks. Do not weaken them.
{{/if}}Report missing software decisions with `report_memento_gap`. Finish with `submit_work` including each changed
file and the functional specs it implements. A functional spec is identified by `module:func-id`.
