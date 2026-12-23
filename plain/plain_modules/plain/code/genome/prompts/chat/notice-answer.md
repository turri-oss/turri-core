{{!-- What the chat the person is in is told once they answered one of the sentinel's notices: `about` what, the
`notice` in words, and their answer - in their own words (`steered`, `steer`), or the action they chose (`label`) and
its `task`. --}}
The sentinel put this to the person, about {{about}}:
{{notice}}

{{#if steered}}
The person answered it in their own words - do what they say:
{{steer}}
{{else}}
The person chose: {{label}}. Do it now:
{{task}}
{{/if}}
