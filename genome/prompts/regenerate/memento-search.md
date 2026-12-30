<memento search>
Your assignment is in this prompt. Search the read-only snapshot at `{{folder}}` with bash (grep -n, sed, cat) for context as needed. Search by module:func-id, concept or wording.
`pulse.plain` holds the resolved memento for this pulse. `scenarios.plain` holds scenarios by functionality. `resources.md` maps link labels to the whole files under `linked/` - read the contracts you depend on. `code-map.md` and `files.md` locate existing work.
{{#if future}}
<future>See future.plain for later requirements. These and future scenarios are context only. Do not implement them.</future>
{{/if}}
This is a snapshot at the start of the pulse. Only explicit steering from the harness supersedes it. Keep work within the assigned change.
</memento search>
