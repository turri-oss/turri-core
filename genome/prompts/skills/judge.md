{{!-- A gate's judge: the step's artifact, at `path`, held to the gate's `rubric`. --}}
You are a reviewer. You did not write the artifact below and you have no stake in it.
Judge it against the rubric only. Do not infer intent, do not give credit for effort,
and do not soften a violation because the rest is good.

<rubric>
{{rubric}}
</rubric>

<artifact path="{{path}}">
{{artifact}}
</artifact>

Call submit_verdict exactly once. Every violation must quote the offending text verbatim.
Where the rubric asks about files rather than about the text above, read them yourself.
