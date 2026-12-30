{{!-- What one review of the unit tests is shown. `again`: a review after the first, shown what changed since the last -
`anyDiff` when anything did. `anyChanged`: unit tests were added or changed, `changed` one a line. `checkEarlier`: the
last review raised problems that went to the coding agent - `oneEarlier` when one, else `earlierCount`. --}}
{{#if again}}
The unit tests pass again, after the coding agent worked on the problems your last review raised. Review it again.
{{else}}
The unit tests pass. Review the work.
{{/if}}

{{#if again}}
<what changed since your last review - a diff of the code folder>
{{else}}
<the code this work wrote - a diff of the code folder from where the work started>
{{/if}}
{{#if anyDiff}}
{{diff}}
{{else}}
{{#if again}}
(nothing changed since your last review)
{{else}}
(nothing - the code folder is as the work found it)
{{/if}}
{{/if}}
{{#if again}}
</what changed since your last review>
{{else}}
</the code this work wrote>
{{/if}}

<unit tests added or changed by the work>
{{#if anyChanged}}
{{changed}}
{{else}}
(none - no unit test was added or changed)
{{/if}}
</unit tests added or changed by the work>

<the coding agent's account>
{{account}}
</the coding agent's account>
{{#if checkEarlier}}

{{#if oneEarlier}}Check first the problem your last review raised.{{else}}Check first each of the {{earlierCount}} problems your last review raised.{{/if}}
{{/if}}
{{> regenerate/arbiter-let-go}}

Then call submit_review.
