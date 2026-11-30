{{!-- A run the time limit stopped. `limit`: the limit, in seconds. `output`: what the run had printed by then. --}}
The harness ran the project's {{what}} script, `{{command}}`, and it had not finished after {{limit}} seconds - the
time limit for a test run - so it was stopped, and counts as failed. This is what it had printed by then:

{{output}}

The output ends where it was stopped: the test running then, or the step after the last one it printed, is the one
that does not finish. Most often a test waits for something that never comes:
- a server or a watcher started in the foreground, instead of in the background and stopped afterwards;
- a prompt waiting for input, or a command that pages its output;
- a network call that never answers - a service on localhost that is not running, a host that is down;
- a lock, a queue or a thread nothing releases, or a loop that never ends.
Find it - run the tests on their own with bash, under `timeout`, a file or a case at a time - and fix what is wrong,
in the test or in the code, against the specification. If the tests are only slow, make them faster: every run has
the same {{limit}} seconds, and a skipped or deleted test does not count as a fix.
