{{!-- The project's or codebase's AGENTS.md files, given to sub-agents, skills and regeneration agents (`src/project-agents.ts`). --}}
{{!-- `code`: a pulse's coding, conformance, review, debugger or script-repair agent; false: a spec-writing skill, testing-script skill or subagent. --}}
<project-agents>
{{#if code}}
Guidance from this project's AGENTS.md - follow its stack, tooling, static-check and testing conventions. Where it describes behaviour, interfaces or internal layout that differs from the specification or your task, the specification and your task win:
{{else}}
Guidance from this project's AGENTS.md - follow its workflow guidance and its stack, tooling, build and testing conventions where they bear on your task. Every ***plain rule and your task's instructions win where they differ, and every behavioural fact in ***plain must hold in the code:
{{/if}}

{{files}}
</project-agents>
