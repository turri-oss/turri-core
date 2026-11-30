{{!-- Sent back after a spec conflict is raised and before it counts: `key` names the two functional specs, `reason` why
the agent says they cannot both hold. --}}
You reported that {{key}} of the specification cannot both hold:

<why>
{{reason}}
</why>

It is recorded. Before it is taken as the answer, check the tests and the code of both against the specification
once more: that each test asserts only what its functional spec says and sets up what it needs without undoing what
the other relies on, and that the code does both where they can both be done. If they can, fix what is wrong and
run the suite. If they still cannot, report it again - the run then stops, and the person decides which is meant.
