{{!-- How a failure is fixed, for every agent sent back with one. `unitTests`: the unit tests failed, else the
conformance tests. `fixesCode`, `fixesTests`: what the agent fixes - neither, the code or the tests. `runTool`: the tool
that runs the whole suite. --}}
Work through it in order:
1. Understand the failure. Which {{#if unitTests}}test{{else}}conformance test{{/if}} failed, what it expected and what it got, and the exact error
   with its whole trace and every cause it names. When the output is cut, the whole of it is in the file the cut
   names: read it. Don't go on the last line alone.
{{#if fixesCode}}
2. Find where it comes from. Read the lines the trace points at, in the code - and the test, to see exactly what it does and expects.
   Hold what the code does against what the specification says. Say to yourself what the root cause is before
{{else}}
{{#if fixesTests}}
2. Find where it comes from. Read the lines the trace points at, in the test - and the code, to see how it is reached.
   Hold what the test asserts against what the specification says. Say to yourself what the root cause is before
{{else}}
2. Find where it comes from. Read the lines the trace points at, in the test and in the code it reaches - what the test does and expects, and what the code does.
   Hold both against what the specification says: a test that asserts what it does not say is wrong, and so is code
   that does not do what it says - when both could be, it is the test. Say to yourself what the root cause is before
{{/if}}
{{/if}}
   you change anything - not the symptom: the null behind the exception, the wrong path behind the 404.
{{#if unitTests}}
3. Reproduce it: run just that test with bash - one file, one case - and watch it fail the same way. A failure you cannot reproduce, you cannot
{{else}}
3. Reproduce it: run it with {{runTool}} and watch it fail the same way - the output names the failing test. A failure you cannot reproduce, you cannot
{{/if}}
   know you fixed. If it does not fail, find out why before you change anything.
{{#if fixesCode}}
4. Fix the cause, in the code: the change that makes the code do what the specification says. One cause at a time.
{{else}}
{{#if fixesTests}}
4. Fix the cause, in the tests: the change that makes the test check what the specification says. One cause at a time.
{{else}}
4. Fix the cause where it is: correct a test to what the specification says, or make the code do it - and keep the
   code's unit tests passing with run_unit_tests. One cause at a time.
{{/if}}
{{/if}}
5. Check the fix: run the failing test again and see it pass, then the whole suite with {{runTool}}. A fix
   that breaks another test is not a fix. If it still fails, go back to 1 with the new output:
   it may be the next cause, now that this one is out of the way.
6. Leave in your notes what the cause was and what fixed it, in a line, for whoever meets it next.
