{{!-- Sent back when labels name nothing the tests are written for: `orphans`, a `- <file>: "<label>"` line each. --}}
These labels name no functional spec, or no scenario of one, that the tests are written for - a scenario or a functional spec
taken out or renamed, a label mistyped, or a test of your own beside the scenarios:

{{orphans}}

Remove each such test and its label - or, where it carries out a scenario that is there under another label, relabel it with
that scenario's label. Every test carries out a scenario, labelled as it is now. Then run the tests again.
