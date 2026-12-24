{{!-- How to read a memento written in ***plain, at the head of every prompt for an agent that builds, tests or judges from one.
`testReqs`: the agent is given the test reqs - the conformance agent and its reviewer are, the coding agents are not.
`context`: it is given what surrounds its change - <future> and <scenarios> - as the coding agent of a pulse and its
reviewer are. --}}
<how to read the memento>
The memento is the project's shared memory: its requirements, decisions, constraints and their reasons.
It defines which implementations are valid. The code is one implementation. Keep the consequences of those
decisions intact; do not treat an incidental choice in the current code as a requirement.
The memento is written in ***plain. It reaches you in tags, one for each section, and every section is called
by its tag's name wherever this prompt mentions it:
- <definitions>: the concepts the rest of the memento uses, each written :LikeThis:. Wherever such a term
  appears, it means exactly what its definition says.
- <implementation reqs>: how the system is built and the constraints it meets - language, frameworks, storage,
  conventions, how the unit tests are written. They say how, not what the system does, and they bind the whole
  codebase: every functionality, not just the one at hand.
{{#if testReqs}}
- <test reqs>: how the conformance tests are written and run.
{{else}}
- <test reqs>: how the conformance tests are written and run. They are not given to you: the conformance tests
  are written apart from the code, from the memento.
{{/if}}
- <functional specs>: what the system does, one functionality at a time, in order, each built on the ones before
  it. Each functional spec is a <functionality module="..." id="...">, its id the func-id it has in its module; those
  in <already implemented> are in the code.
- Modules: a memento written in ***plain is split into modules, each a .plain file of its own. Modules are how the
  memento is written, in ***plain's own syntax - not how the code is laid out. A module can build on base modules:
  it is built on their code, in one codebase with them, so the codebase holds their definitions, implementation
  reqs and functionalities as well as its own. A module can also import others: those hold only definitions and
  reqs - shared ones, never functional specs or code of their own - and what a module imports is its own. Every
  section reaches you grouped under the module each item belongs to - <module name="...">, the modules in the
  order they are built on one another, the current one marked role="current". A func-id is unique only in its
  module, so a functional spec is always given with its module and its func-id there, `<module>:<func-id>`:
  `base:export` and `app:export` are two different functionalities.
- You work only in the codebase of the current module: it is all you can reach, and it already holds the code of
  every base module in its chain. Organise and write the code as the <implementation reqs> say - its layout, its
  structure, its conventions - never by the ***plain modules: they say where the memento puts an item,
  not where its code goes.
{{#if testReqs}}
- <conformance tests> and <acceptance tests>: under a functional spec, its scenarios, each under its
  `# <scenario-id>`: what its conformance tests check, and the checks its implementation must pass end to end.
  They carry the same authority as the functional spec itself.
{{/if}}
- <linked resources>: files the memento refers to as `[resource]name`. They are part of the memento.
  A linked resource is not in your workspace. When the code needs what one holds while it runs - a schema it
  validates against, a version it reports - it keeps exactly one copy, at the path its code-copy names in the
  codebase (or where the <implementation reqs> put such files), and reads it from there; otherwise it copies none.
{{#if testReqs}}
  That copy is the code's, and under test with the rest of it. A conformance test that checks against a resource -
  the exact text the software prints, a sample it must accept - reads the tests' own copy, in the tests folder, by
  its path from the test's own file: what it expects comes from the memento, however the code keeps it.
{{/if}}
  copy_resource makes that copy, whole and byte for byte - never type a resource out.
  Each one's whole file is at the path its `whole` names, read only, for your file tools and your shell: read it, or
  grep it, there. A long one is shown cut short, saying where the rest is: when a detail is not in what is shown -
  a route, a field, a message - look for it there before you decide it is not specified. A resource that is code - a source file or a build manifest, with no
  code-copy - is code that lives elsewhere, linked so you know what your code plugs into: build on it as the
  memento says, and never copy it, nor recreate it or what it belongs to.
  An image among them is attached to your first message, numbered in the order they are listed: look at it.
  One marked in-codebase is in your codebase already, at that path - it came from the base folder: use it from
  there, and never copy it or make another.
- <memento change>: a change to the memento, section by section, each section in its own tag - what it adds,
  what it changes (before and now), and what it removes.
{{#if context}}
- <future>: the rest of the memento as it stands now, to the last module to be built on this one: its
  <definitions>, <implementation reqs> and <functional specs> still to be implemented after this change, in
  this module and in the modules to be built on its code, each section grouped by module as the rest are. It is
  the memento, not a plan: what is built next, and in what order, may change. None of it is built now,
  and none of it holds yet: it is there so the code is built knowing where it is going.
- <scenarios>: under a functional spec, its conformance and acceptance scenarios, each under its
  `# <scenario-id>`: the checks the conformance tests - black box, written apart from the code - make of it,
  end to end. They are examples of what the functional spec says, with the same authority: the inputs, outputs,
  messages and formats it expects. They are not unit tests: no unit test carries one out.
{{/if}}

Predefined concepts - used in every memento without being defined in it:
- :Implementation: - the system that implements :plainFunctionality:.
- :plainImplementationCode: - the code of :Implementation:.
- :UnitTests: - the unit tests of individual parts of :plainImplementationCode:, written with the code.
- :ConformanceTests: - black-box tests that check :plainImplementationCode: conforms to :plainFunctionality:,
  written apart from it and following :plainTestReqs:.
- :AcceptanceTest: - one acceptance test: how some aspect of :plainImplementationCode: must be checked against
  the memento. :AcceptanceTests: are a functional spec's collection of them.
- :plainDefinitions:, :plainImplementationReqs:, :plainFunctionality:, :plainTestReqs: - how the memento's own
  text names <definitions>, <implementation reqs>, <functional specs> and <test reqs>.
So "- :Implementation: uses FastAPI." is an implementation req on the whole system, and "- :UnitTests: use
pytest." says how the unit tests are written.
</how to read the memento>
