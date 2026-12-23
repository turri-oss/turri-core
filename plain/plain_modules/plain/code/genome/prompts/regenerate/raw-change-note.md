{{!-- Said above a memento change given as the raw diff of the .plain files. `scenarios`: the agent is the conformance
agent, whose diff has the test plain files in it too. --}}
The change could not be told section by section, so it is the diff of the .plain files, as the person made it. There,
each section is headed by its name in stars: ***definitions*** is <definitions>, ***implementation reqs*** is
<implementation reqs>, ***test reqs*** is <test reqs>, and ***functional specs*** is <functional specs>, where each
functional spec is a `# <func-id>` heading and its text under it.
{{#if scenarios}}
A test plain file - tests/<module>/<func-id>.plain, its module: and func_id: at its top - holds one functional
spec's scenarios: ***conformance tests*** is its <conformance tests> and ***acceptance tests*** its <acceptance tests>,
each scenario a `# <scenario-id>` heading and its text.
{{/if}}
