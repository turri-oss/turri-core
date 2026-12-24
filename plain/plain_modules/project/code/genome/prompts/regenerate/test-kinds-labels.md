{{!-- Sent back when the labels of functional specs are missing: `which` names them, `missing` lists what is missing, a
`- ` line each. `empty`: the tests folder holds no tests. `fileLabel`, `conformanceLabel`, `acceptanceLabel`: the labels,
for the first of them. --}}
{{#if empty}}
There are no tests in your tests folder - nothing ran. Whatever a build folder or an earlier report there says, write the conformance tests of {{which}} now, as files in your tests folder, labelled as below:
{{else}}
The tests are not labelled yet as the scenarios they carry out. Missing, for {{which}}:
{{/if}}

{{missing}}

Every file of a functional spec's tests carries its label, in a comment of its own line: "{{fileLabel}}". A file that tests several functional specs has one such line for each.
Every scenario is carried out by at least one test, with a comment right above it: "{{conformanceLabel}}" or "{{acceptanceLabel}}" - one not carried out yet is written as a test of its own.
Add every label missing above. Keep every label and every test that is there already: adding one scenario's label never takes another's away. Then run the tests again.
