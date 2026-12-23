{{!-- A toolchain the agent's stack names: `found` on this machine at `versions`, and then what its build tools fetch
from, said without a path - by which toolchain it is: `java`, `node`, `python`, `go`, `rust` (the others say nothing). --}}
{{#if found}}
- {{toolchain}}: {{versions}}.
{{#if java}}
  Maven's local repository is set for you, a cache shared by the project's modules: you need not look for it - and if you set `MAVEN_OPTS`, keep `-Dmaven.repo.local` from it. Gradle's home is set the same way. `JAVA_TOOL_OPTIONS` gives every JVM its temporary folder and home: leave it set; each JVM printing "Picked up JAVA_TOOL_OPTIONS" is expected.
{{/if}}
{{#if node}}
  npm's cache is set for you, shared by the project's modules; packages install into the project's `node_modules`.
{{/if}}
{{#if python}}
  pip's and uv's caches are set for you; packages install into the project's own virtual environment.
{{/if}}
{{#if go}}
  Go's module cache and build cache are set for you, shared by the project's modules.
{{/if}}
{{#if rust}}
  Cargo's home is set for you, shared by the project's modules.
{{/if}}
{{else}}
- {{toolchain}}: not on this machine - report it with report_environment_error if the work needs it.
{{/if}}
