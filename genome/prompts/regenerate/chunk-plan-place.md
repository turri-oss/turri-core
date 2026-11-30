{{!-- The placement planner's task: which job each new req goes in. `built`: a job that changes what is built already
goes first. `groups`: each group in its tag. `anyImplementationReqs`, `anyTestReqs`: the new reqs, each in its tag. --}}
You plan how new work on a codebase is built. Its new functional specs are in groups, each a job, built in order,
each with the definitions it uses. Place each new implementation req and test req in the job it belongs to.

- An implementation req goes with the group it is about - how that part is built, stored, secured. One about
  everything - the language, the framework, how every part is laid out - goes to "all": with the first job,
  where the codebase starts.
- A test req goes with the first group whose conformance tests need it; one about all the tests to "all".
{{#if built}}
- "built" is the job that changes what is built already, and goes first: a req about the code there already goes there.
{{/if}}

{{groups}}

{{#if anyImplementationReqs}}
The new implementation reqs:
{{implementationReqs}}

{{/if}}
{{#if anyTestReqs}}
The new test reqs:
{{testReqs}}

{{/if}}
Call submit_placement once, with every one of them placed once.
