{{!-- What a conclusion of the sentinel's is about, in a few words: the check the person asked for, or a pulse - of a
module, when it has one. --}}
{{#if isCheck}}the check you asked for{{#if hasModule}} of {{module}}{{/if}}{{else}}{{#if hasModule}}{{module}}{{#if hasPulse}} pulse {{pulse}}{{/if}}{{else}}pulse {{job}}{{/if}}{{/if}}
