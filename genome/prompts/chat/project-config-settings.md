{{!-- One config file's settings, for the chat's agent: a project's (`here`, the session's folder, or one in `folder`,
built in `modulesDir`) or a module's own (`ofModule`, over `projectFile`, for `fileModule`) - which says only what it
sets itself (each `show...`). A project whose modules have files of their own (`perModule`) leaves their scripts to them.
`hasBuildInto`: the project builds into `buildInto`, as written in the file. `hasCaptureFrom`: it is captured from
`captureFrom` and builds into no folder. --}}
{{#if ofModule}}
{{file}}, over {{projectFile}}, for {{fileModule}}.plain and every module built on it that has no file of its own - what it sets itself, and the testing scripts it builds with; the rest is {{projectFile}}'s:
{{else}}
{{#if here}}
{{file}}, for the modules here:
{{else}}
{{file}}, for the modules in {{folder}} - built in {{modulesDir}}:
{{/if}}
{{/if}}
{{#if hasModule}}
- module: {{module}}{{#if hasWhere}} (paths relative to {{folder}}){{/if}} - the module to build when the user does not name one.
{{/if}}
{{#if hasBuildInto}}
- build-into: {{buildInto}} - every module here is built into that folder, on the application already there: the person's,
  built on, never set up anew. A change to it - a feature, a fix - needs no capture first, and is ***plain like any other:
  write only what the change needs - a module when there is none yet, its implementation reqs the application's stack and
  layout as its code shows them (read it), and a functional spec for the change - then parse and regenerate. What no memento
  describes stays as it is. /capture is for writing down what is already there, if the person wants that.
{{/if}}
{{#if hasCaptureFrom}}
- capture-from: {{captureFrom}} - this ***plain is captured from that codebase, and regenerated in plain_modules/: the
  codebase is never written. Built into it instead, the code is regenerated in the codebase itself, on the code there:
  `build-into: {{captureFrom}}` in this file, before any module is built in plain_modules/ - which `turri --in-place` writes
  as it opens.
{{/if}}
{{#if ofProject}}
- conformance tests: written for every functional spec with scenarios - the conformance and acceptance scenarios of its test plain file - once the module's code is built, before anything is built on it. A functional spec with an empty test plain file is not tested. To have one tested, write its scenarios with the file tools, then call regenerate.
{{/if}}
{{#if showReview}}
{{#if review}}
- review: true - the code and its tests are reviewed once they pass: two reviews at most, the arbiter weighing the second.
{{else}}
- review: {{#if reviewFalse}}false{{else}}not set, so off{{/if}} - the code and its tests are not reviewed: a pulse lands once its tests pass.
{{/if}}
{{/if}}
{{#if showCoding}}
- coding-model: {{coding}}{{#if codingInherited}} (from harness-model){{/if}} - what pulses run on, unless a call names another model.
{{/if}}
{{#if showJudge}}
- judge-model: {{judge}}{{#if judgeInherited}} (from coding-model){{/if}} - the reviews and the debugger.
{{/if}}
{{#if showHarness}}
- harness-model: {{harness}} - the model you start with.
{{/if}}
{{#if hasRoleModels}}
{{roleModels}}
{{/if}}
{{#if showLimits}}
- turn limits: {{#if hasAll}}{{all}}s each{{else}}two minutes each{{/if}}{{#if hasLimits}}; {{limits}}{{/if}}.
{{/if}}
{{#if agentTesting}}- experimental.agent-testing: true - agents run the full suites directly, without testing scripts. Do not request or write them.
{{else}}- unit testing script: {{#if hasUnit}}{{unit}}{{else}}{{#if perModule}}none for the whole project - each module's file below names its own{{else}}none found - every build stops until there is one{{/if}}{{/if}}
- conformance testing script: {{#if hasConformance}}{{conformance}}{{else}}{{#if perModule}}none for the whole project - see each module's file{{else}}none found{{/if}}{{/if}}
{{#if hasPrepare}}
- prepare script: {{prepare}} - run on the build before every conformance testing script run, which runs only once it passes
{{/if}}
{{#if hasBuildInto}}
{{#if copy}}
- testing-scripts-run-on: copy - the testing scripts run on this machine on a fresh copy of the code alone - without this project and the conformance tests folder in it; `testing-scripts-run-on: in-place` (the default) runs them on the codebase in place.
{{else}}
- testing-scripts-run-on: in-place - the testing scripts run on this machine on the codebase in place, reusing its installed dependencies and build caches; `testing-scripts-run-on: copy` runs them on a fresh copy of the code alone.
{{/if}}
{{else}}
{{#if showRunOn}}
{{#if copy}}
- testing-scripts-run-on: copy - the testing scripts run on this machine, on a fresh copy of each module's code; `testing-scripts-run-on: in-place` (the default) runs them on the code in place.
{{else}}
- testing-scripts-run-on: in-place - the testing scripts run on this machine on the code in place, from the project, against the host codebase; `testing-scripts-run-on: copy` runs them on a fresh copy of each module's code.
{{/if}}
{{/if}}
{{/if}}
{{/if}}