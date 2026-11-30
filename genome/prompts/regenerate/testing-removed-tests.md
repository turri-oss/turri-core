{{!-- `removals`: the test files that lost tests, one a line. `subject`: what was removed - "unit tests". --}}
Tests disappeared while you were working:

{{removals}}

Removing {{subject}} is only acceptable when a test asserts nothing meaningful - a test that
cannot fail, duplicates another exactly, or tests a thing the specification does not require.
A test that is inconvenient, slow, or currently failing is not a reason to remove it.

Restore every test you removed, unless it meets that bar. If a removal does meet it, keep it
removed and state plainly which test it was and why it asserted nothing.
