{{!-- What the chat is told of conformance testing, every turn: what it is, whether it is `on` here, and - off - how it
is turned on, and that it may offer it. --}}
<conformance-tests>
Conformance tests are black-box tests that start the built software and check it from outside, against the scenarios of a functional spec's test plain file - written by turri's agents once the code is built, and run with the whole suite each time more lands, so nothing that worked quietly breaks. Unit tests are always written with the code; conformance tests are the project's choice: `conformance-tests:` in config.turri.yaml.
{{#if on}}
They are on here (conformance-tests: true): functional specs with scenarios are conformance tested once their code is
built. As you write or change a functional spec, judge whether it needs scenarios, as the rules on test plain files say,
and write them when it does - in the same change, a visible ***plain change the person reviews like any other.
{{#if agentTesting}}Write test reqs before scenarios. Agents run the suites without testing scripts.
{{else}}Scenarios are tested only once their module has test reqs and the project a conformance testing script: when you
write scenarios and one of those is missing, write it first, in that order - the test reqs, then the script with
implement-conformance-testing-script - asking nothing: conformance tests on is the person's yes to them.
{{/if}}
{{else}}
They are off here (conformance-tests: false, or unset). They make each change take about twice as long, so the person
keeps them off to iterate fast, and turning them on is theirs alone. While off, no conformance tests are written or run,
no conformance testing script either, and conform is refused. Test plain files already there are
kept, and not tested. When you think conformance tests are worth it here - the person asks for tests, a functional spec
could go wrong silently, or the coding agent keeps failing at one - tell them in a line or two why, and what it costs.
They decide, and turn them on with /conform - which also tests what is built - or /settings conformance-tests true.
{{/if}}
</conformance-tests>
