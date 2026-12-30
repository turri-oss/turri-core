{{!-- Sent back when conformance tests are in the code folder, `codeDir`: `files`, a `- ` line each. `toTestsDir`: to
the agent writing the tests, whose folder is `testsDir` - else to the one writing the code. --}}
These are conformance tests, in the code folder ({{codeDir}}), where they do not belong:

{{files}}

{{#if toTestsDir}}
Conformance tests live in your working directory, {{testsDir}}, and nowhere else. Move these there - labelled as they must be - and remove them from the code folder; the harness runs only that folder as the conformance suite.
{{else}}
Conformance tests are not yours to write: the conformance step writes them, in the module's tests folder. Remove these from the code folder. Your tests are the unit tests - write them as unit tests.
{{/if}}
