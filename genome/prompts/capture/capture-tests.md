{{!-- The original's tests in a feature's files, for its writer: `files`, a line each with its lines and test names, and
`budget`, the scenarios it may write. `anyTests`: some file of the feature is a test, together `lines` long. --}}
<the original's tests>
{{#if anyTests}}
The original tests your feature's files in {{lines}} lines - you may write up to {{budget}} scenarios, the most where these are densest:
{{files}}
{{else}}
No file of your feature is a test of the original - its tests may be elsewhere: grep for what it does. You may write up to {{budget}} scenarios.
{{/if}}
</the original's tests>
