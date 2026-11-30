{{!-- A prompt (`prompt`), led by the notes earlier agents left on the codebase - `notes`, when `hasNotes` - and told to
update them for the next. `where`, `run`, `assumptions`, `pitfalls`, `pulses`: the notes' section names. --}}
{{#if hasNotes}}
<notes from earlier agents>
{{notes}}
</notes from earlier agents>

Earlier agents on this codebase wrote these down, to spare you exploring from scratch; they may be out of
date - how to weigh them is below. The pitfalls include what earlier reviews sent tests back for: write your
tests so they would pass those reviews the first time.
{{else}}
No earlier agent has left notes on this codebase yet.
{{/if}}

{{prompt}}

Before you finish, call update_notes to leave the next agent on this codebase what you learned - a fresh
session that knows nothing of your work. Update them, do not rewrite them: add a line, change one that is
no longer true, remove one that is wrong. In short lines, per section:
- {{where}}: entry points, layout, where each functionality and its tests live.
- {{run}}: the commands that build, run and test it, and what had to be installed for them.
- {{assumptions}}: what you assumed where the specification is silent - a format, a default, a
  choice it leaves open - and the tests that assert it, when any do: "A Dash drains Pulses at 1/s - asserted in
  predators.test.ts, The Dash". One no test asserts is written down all the same. Build on the assumptions
  already there; change or remove one the moment the code or the specification shows it wrong - and the tests
  it names with it.
- {{pitfalls}}: what went wrong and what fixed it, approaches that did not work.
- {{pulses}}: written by turri as each pulse ends - read them, never write them.
A behaviour you had to decide that the person would want to decide - not a detail of how - is not a note: report
it with report_spec_gap, with the assumption you made meanwhile.
Each line stands on its own, for someone who never saw your work. When and where it came from is added
to it for you - do not write it. Where two lines disagree, the later one is right: change the older one
rather than add a contradicting line. Leave a section with nothing new alone: "none" is not a note.
Stubborn on the specification, flexible on the assumptions: the specification is never an assumption, and
never copied here. Where an assumption and the specification disagree, the specification is right.
