{{!-- A step picked up after the run was interrupted part-way through it, in the session that was running it. `gate`:
a review checks the step, against the artifact at `artifact`. --}}
This skill run was interrupted during step '{{step}}' and has been resumed. Your session is as
it was when it stopped.
Check what is already on disk before doing anything - the memento written so far, and any artifact -
and continue the step from where it stopped. Do not redo what is done, and do not ask the user again
for anything they have already answered.
{{#if gate}}

When the step is done, call write_artifact with path "{{artifact}}" as before.
{{/if}}
