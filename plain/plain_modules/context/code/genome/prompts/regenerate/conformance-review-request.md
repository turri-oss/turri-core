{{!-- What one review of the conformance tests is shown. `again`: a review after the first, shown what changed since the
last - `anyDiff` when anything did. `changed`: the test files the run added or changed, one a line. `anyEarlier`: the
problems of the last review the conformance agent was given, `earlier`, numbered. --}}
{{#if again}}
The conformance suite and the unit tests pass again, after the conformance agent worked on the problems your last review raised. Review the tests again.
{{else}}
The conformance suite and the unit tests pass. Review the tests the run added or changed.
{{/if}}

{{#if again}}
<what changed since your last review - a diff of the tests folder>
{{else}}
<the tests this run wrote - a diff of the tests folder from where the run started>
{{/if}}
{{#if anyDiff}}
{{diff}}
{{else}}
{{#if again}}
(nothing changed since your last review)
{{else}}
(no diff - read the files listed below)
{{/if}}
{{/if}}
{{#if again}}
</what changed since your last review>
{{else}}
</the tests this run wrote>
{{/if}}

<tests added or changed by the run>
{{changed}}
</tests added or changed by the run>

<the conformance agent's account>
{{account}}
</the conformance agent's account>
{{#if anyEarlier}}

The problems of your last review the conformance agent was given:
{{earlier}}
{{/if}}
{{> regenerate/arbiter-let-go}}

Then call submit_review.
