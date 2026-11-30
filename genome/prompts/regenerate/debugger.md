{{!-- The debugger's task: a fresh look at a failure the agent at work keeps hitting. `conformance`: it is the conformance
suite's, whose tests are in `testsDir`, else the unit tests'. `timedOut`: the time limit stopped the run, else it failed
the same way `times` times in a row. `task`: the specification, or what the change is meant to do. `hasScript`: the
testing script is given, `scriptPath` and `script`. `hasRun`: how the run ended against its time limit, `timing`.
`failure`: the end of the failing run's output. --}}
{{#if timedOut}}
The {{#if conformance}}conformance{{else}}unit{{/if}} testing script of the codebase in {{buildDir}} did not finish: the time limit stopped it. You look at it with fresh eyes.
{{else}}
The {{#if conformance}}conformance{{else}}unit{{/if}} tests of the codebase in {{buildDir}} have failed the same way {{times}} times in a row. The {{#if conformance}}conformance agent{{else}}coding agent{{/if}}
keeps changing things and the failure does not move: it has not seen the cause. You look at it with fresh eyes.
{{/if}}
{{#if conformance}}
The conformance tests are in {{testsDir}}: black box, they reach the code from outside as the testing script runs them.
{{/if}}

Find the root cause - the one thing that makes this failure happen - and the change that fixes it. Read the failing
run below, the tests it names, the code they exercise, the build files (pyproject.toml, package.json, go.mod, pom.xml,
...) and the testing script below: it decides pass or fail, and how and where it runs the tests is often the cause.
Look the error up on the web when it is one a library or tool is known for. Think about what the {{#if conformance}}conformance agent{{else}}coding agent{{/if}} may have
missed rather than what it has already tried: a test runner that does not put the code on its import path, an
in-memory database that every connection opens empty, a name that shadows another, a configuration a tool needs.
{{#if conformance}}
The specification below decides which is wrong: a test that asserts what it does not say, or code that does not
do what it says. Say which in fix - the conformance agent fixes either.
{{/if}}

You change nothing - you only read. When you know, call submit_diagnosis: the root cause, with the evidence for it,
and the fix - which files, and exactly what to change in them.

{{#if conformance}}
The conformance agent changes the code, its unit tests and the conformance tests, nothing else: never the testing
script, never this machine, never what the run is given. The script decides, and the tests and the code fit what it
needs - a folder, a test runner, a tool in the build's dependencies. Set
{{else}}
The coding agent changes the code and its unit tests, nothing else: never the testing script, never this machine. The
script decides, and the code fits what it needs - a folder, a test runner, a tool in the build's dependencies. Set
{{/if}}
at_fault when no code and no tests could pass it, and the work stops for the person to fix it:
- script: the testing script itself is wrong - it overwrites the tests' exit code, checks the wrong folder, calls a
  tool wrongly. Quote its lines in root_cause, and say in fix what to change in it.
- machine: this machine lacks what the script runs - an interpreter (`python`), a toolchain, a system library - not
  a package the build can declare, which is the {{#if conformance}}conformance agent{{else}}coding agent{{/if}}'s. Say in root_cause what is missing, and the output
  that shows it.
{{#if conformance}}
- environment: what the run is given, which only the person can provide - a credential the run reads missing, empty
  or rejected (a 401 or 403 from a provider for a token no test made up), an account, plan or quota a service
  refuses, a service the specification names that cannot be reached at all. Not what a test sets up itself - a
  credential, a variable or a fixture: that is the tests'. Say in root_cause what the person has to provide, and
  where the run reads it from.
{{/if}}
Leave it out when the code or its tests are what is wrong.
{{#if timedOut}}

<timed out>
The run's output ends where the time limit stopped it: the test running then, or the step after the last one it
printed, is what did not finish. Find what kept it:
- something hangs - a test or the code waits on input, keeps a server in the foreground, never exits, loops, blocks
  on a lock or a network call that never answers: the root cause and the fix, as for any failure;
- nothing hangs - the output shows the run making steady progress right up to the limit (installing, building, test
  after test passing) and it needs more time than a test run may take: set too_slow, and say in root_cause from the
  output how far it got and what took the time. No agent can give it more time: the work stops, and the person is
  told to raise the limit. Judge from the output and the files, never from the time alone.
</timed out>
{{/if}}

{{#if conformance}}
<specification>
{{else}}
<what the change is meant to do>
{{/if}}
{{task}}
{{#if conformance}}
</specification>
{{else}}
</what the change is meant to do>
{{/if}}
{{#if hasScript}}

<testing script path="{{scriptPath}}">
{{script}}
</testing script>
{{/if}}

<failing run>
{{#if hasRun}}
{{timing}}

{{/if}}
{{failure}}
</failing run>
