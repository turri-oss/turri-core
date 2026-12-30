{{!-- What the conversation's agent is asked to do about two functional specs that contradict each other: the
`conflict` described, how many `times` the conformance run's agent found it, and the two (`one`, `two`, in their files). --}}
{{conflict}}

Regeneration stopped on it: the conformance run's agent found them conflicting, {{times}} times -
functional spec {{one}} ({{oneFile}}) and functional spec {{two}} ({{twoFile}}). Now:
1. Run the analyze-2-func-specs skill (cultivate) on these two functional specs, to confirm they conflict.
2. If they do, run the resolve-spec-conflict skill on the pair, to work out what could be changed - but change nothing yet.
3. Tell the user exactly what the conflict is - both functional specs as they read, and the behaviour that cannot satisfy both -
   and put the decision to them with ask_user: the ways out resolve-spec-conflict found, and Something else. Suggest they
   simply decide which is meant; it is their call, not yours.
4. Only once they have decided, make the change they chose to the .plain file it belongs in - either module's -
   and regenerate it - its conformance tests follow it.
If analyze-2-func-specs finds the two compatible, tell the user so, and that the conformance tests of these two are what
kept failing - offer to conform them again.
