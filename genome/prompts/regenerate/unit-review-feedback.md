{{!-- The review's problems, for the coding agent: `problems`, numbered, one a line. `submitAfterReview` and
`reviewLesson`: how it answers them, and the lesson it leaves. --}}
The unit tests pass. A review of the work found where the code does not yet do what the specification says, or its
tests do not yet test it - each, exactly:

{{problems}}

Fix every one: make the code WRONG names do what the specification says, write the tests that are missing, and
make the weak ones assert what the specification says - the exact outcome, so they fail when it breaks. Then run
the unit tests. One you are sure the review is wrong about, decline, and say why.
{{submitAfterReview}}
{{reviewLesson}}
