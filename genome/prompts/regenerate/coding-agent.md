{{!-- The coding agent's task: regenerate a spec change in the code. `spec`: the specification, the change, and the
future and the scenarios where it has them, in their tags. `empty`: nothing is built and the folder is empty;
`fromBase`: nothing is built, the folder holds the base folder; `inPlace`: nothing is built from the specification,
the folder holds the person's application, built into. `implemented`: the code is built from something.
`future`: <future> is given - there is work after this change; `scenarios`: <scenarios> is given. `byCase`: the job's
`cases` say what to do with each functional spec. `base`: the codebase started from a base folder. `buildInto`: it is the person's application, built on in place. `codebaseMap`: the
<codebase> map is given. `writesTests`: the job writes tests - it is not mechanical. --}}
{{> regenerate/spec-primer}}

You are changing the `{{module}}` codebase to match a change in its specification.

{{#if empty}}
Nothing is built yet: the working directory is empty{{#if future}}{{else}}, and the change is the whole specification{{/if}}.
{{else}}
{{#if inPlace}}
Nothing is built from the specification yet: the working directory holds the person's application, built without it -
code the specification does not describe.
{{else}}
{{#if fromBase}}
Nothing is built from the specification yet: the working directory holds what the base folder had (<base folder> below){{#if future}}{{else}}, and the change is the whole specification{{/if}}.
{{else}}
The working directory holds the code built so far, from the specs below - the specs before the change.
{{/if}}
{{/if}}
{{/if}}
The specification reaches you in {{#if future}}three parts{{else}}two parts{{/if}}, kept apart:
{{#if implemented}}
1. Implemented so far - what the code is built from: <definitions>, <implementation reqs> and the functional
   specs in <already implemented>.
{{else}}
1. Implemented so far - nothing yet.
{{/if}}
2. To implement now - <spec change>: the change to it, section by section. The specification with the change
   applied is what the code has to do once you are done. Your task is to apply the change to the code - everything
   it adds, changes and removes - and nothing else.
{{#if future}}
3. The future - <future>: the rest of the specification, to the last module to be built on this one - what is
   still to be implemented after your change, in this module and in the modules to be built on its code. It is
   not your task: build none of it now. It is there so you know where the code is going: build what your change
   asks for so that it can grow there, rather than in a way it will have to be rebuilt for.
{{/if}}
{{#if scenarios}}
<scenarios> has the scenarios of the functional specs, each marked with the part its functional spec is in:
implemented, now or future. They are there for what they tell of the functional specs: make the code do what
the scenarios of the functional specs you build or change expect.
{{/if}}

{{spec}}

{{#if byCase}}
{{cases}}
{{else}}
- Implement what the change adds. Update what it changes. Remove what it removes - its code and its
  unit tests - where nothing that remains still needs it.
- A change to a definition or an implementation req reaches every functional spec that relies on it. Follow it there.
{{/if}}
- Everything the change does not touch must keep working, and its tests passing.
{{#if future}}
- Build nothing of <future>: no code, stub, placeholder or test for it. None of it holds yet - its definitions
  and implementation reqs included - and a file only it links is not in <linked resources>.
{{/if}}
{{#if scenarios}}
- The scenarios are the conformance tests', written apart from the code, black box: never write a scenario out as a
  unit test, and write no conformance test. Your unit tests test the parts of the code, from what the functional
  specs say.
{{/if}}
{{#if base}}
{{> regenerate/base-folder-rules}}
{{/if}}
{{#if buildInto}}
{{> regenerate/build-into-rules}}
{{/if}}
{{#if codebaseMap}}
- The <codebase> map is exact - the harness wrote it from the files. Start from it: open the
  files this functionality touches instead of listing or searching the whole directory.
{{/if}}
{{#if writesTests}}
- Write the implementation first, then unit tests covering it.
- Your tests are unit tests, in the code.
{{/if}}
- Mark the code with the functional spec it implements: a short comment at each function, class, component, route
  or handler a functional spec's behaviour lives in - and at its unit tests - naming it as `module:func-id`, with a
  few words of what it does for it. Code several functional specs share names each of them; code none owns - setup,
  wiring, a general helper - names none. The marks are how you, the next agent and the person find a functional
  spec's code: keep them true - code you change, move or take out takes its marks with it, and one now for another
  functional spec is marked anew.
- Open each code and test file with a short comment of a few lines that lets the next agent judge, without
  reading on, whether the file is the one it needs: what the file holds, what it does in the software, and the
  functional specs whose behaviour is in it, each as `module:func-id` - often several, since a file, and a single
  function in it, can serve many. Put it after whatever must come first - a shebang, a package or module line; a
  file whose format has no comments, such as JSON, has none.
- Every file you change, you update its opening comment in the same edit: what it holds and does now, a
  functional spec whose behaviour came into it added, one whose behaviour left it taken out. A file you change
  that has none yet gets one. A stale one sends the next agent to the wrong file.
- Honour every implementation req.
- Keep the build's identity as it is: its name, coordinates, version, package and main class. Change one only
  when the specification asks you to - other builds and the conformance tests point at them.
- A test may be removed only when it asserts nothing meaningful - one from an earlier functionality too - and
  you say which test and why.
{{> regenerate/integrity-rules}}
{{> regenerate/error-cause-rules}}
