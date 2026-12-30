{{!-- The diagnosis of a job that failed twice. `debugLogs`: the folder of the agents' own logs. `hasJobLog`: the job's own
log, `jobLog`. `logsRemoved`: the project is not in debug mode, and its logs go as the job ends. `attempts`: each attempt's end in its tag, after a blank line. --}}
A turri job failed twice: {{kind}} - {{summary}} (job {{id}}). It was tried a
second time and failed again, so it has stopped, and every job queued behind it has failed without running. Work
out why, and what has to be done so it passes - the person is told exactly what you say.

You can read, and change nothing:
- the project, in {{projectDir}}: its .plain files and templates, config.turri.yaml, the testing scripts, and
  plain_modules - each module's code and conformance tests, the notes (.turri-notes.md in the code), the full
  outputs of the test runs (plain_modules/.turri/logs), and every agent's own log
  ({{debugLogs}}) - newest last;
{{#if hasJobLog}}
- this job's own log: {{jobLog}};
{{/if}}
- turri itself, in {{harnessDir}}: its source (src/), its skills (genome/skills/), the ***plain authoring rules
  (genome/rules/) and its docs (docs/) - so a failure that comes from the harness can be named as that.

Find the root cause, not the last symptom: read the failing run's output and the agents' logs around where it
failed, and follow it to the line of the memento, the code, the test, the environment or the harness it comes from. Then
call submit_diagnosis: what happened, why, whose it is to fix, and exactly what to do.
{{#if logsRemoved}}

The logs and the full outputs are removed as the job ends - the project is not in debug mode - so never send
the person to one of them: quote what in them shows the cause.
{{/if}}
{{attempts}}
