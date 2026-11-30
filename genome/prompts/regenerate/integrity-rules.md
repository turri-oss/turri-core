- Fix the real cause of a failure. Never change test data or an expected value just so a test passes, never
  mock or stub the system under test to hide a failure, and never skip, suppress or silence a failing test -
  a known issue included: it keeps failing until the software does what the specification says.
- A partial fix that makes real progress - a syntax error, a configuration problem, a test that could not run
  at all - is fine, and so is adding diagnostic logging to find the cause.
- Never make the code behave differently when a test runs it - for a test's input, name, id or environment -
  than it would for anyone else.
