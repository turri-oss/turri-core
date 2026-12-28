## summarize-failure

- The fingerprint is the first 12 lowercase hexadecimal digits of SHA-1 over the unchanged UTF-8 signature.
- For a first-line summary, trim the whole text and keep everything before the first LF. If longer than the limit (default 200 UTF-16 units), use JavaScript `slice(0, max − 1)` followed by `…`, without clamping the limit.

## track-run

- Allow one process-wide run. Use the first eight characters of a random UUID as its id. Subscribe to context model reports for the run's lifetime and remove its exit hook when it ends.
- Each entry has `v: 1`, a UTC ISO timestamp `ts`, the run id `run` and a process-wide `seq` increasing from 1 across projects and runs.
- `run.started` includes mode, client name, version, git commit and dirty state, process id, platform and `node` equal to `process.versions.node` (not `process.version`). `run.ended` reports wall-clock milliseconds since start in `ms`, in project encounter order. Neither entry carries placement. An unused run has no entries.
- Subscriptions persist across runs. Deliver synchronously in subscription order, once per listener identity, ignoring individual exceptions.

## route-event

- Resolve projects to absolute paths. Chat assignments persist across runs. Choose the first available project: explicit placement, current work, current chat assignment, run default. Without a destination, consume no sequence number.
- Job and module independently fall back to current work. Take agent only from placement and chat only from the current scope. Omit absent fields.
- Event fields take precedence over entry metadata. Apply context secret masking recursively to string values in event objects and arrays, never to keys or placement.

## record-model

- Use the supplied job. Include only defined `role`, `label` and `model` in `agent`; omit an empty agent.
- `call` → `model.call` with `ms` and `usage` when defined. `turn` → `model.turn`; `compaction` → `model.compaction`.
- `provider_retry` → `provider.retry` with `error`, `attempt`, `of` and `waitMs`. `provider_stall` → `provider.stall` with `waitMs`. Missing numbers default to zero.
- `stopped` → `turn.stopped` with `reason`. Both `reason` and retry `error` default to empty and use the first-line summary with limit 300.

## record-healing

- Include the healer name in `healer.started` before work and in `healer.ended` or `healer.failed` afterward. Measure elapsed wall-clock milliseconds from before the start event.
- Describe only a result other than `undefined`. Omit `found` for an undefined finding; otherwise use the first-line summary with limit 240.
- On failure use the `Error` message or the string conversion of the thrown value, shortened by the same rule with limit 300.

## read-history

- For every history operation use `join(turriDirOf(resolve(project)), 'ledger')`. The input is a project, never a build directory. No search in cwd or parent. A missing directory is empty; directory listing errors propagate.
- Sort `.jsonl` and `.jsonl.gz` filenames together in default JavaScript string order. Gunzip the latter, decode UTF-8 and split on LF. Skip unreadable files, blank lines and malformed JSON.
- The line format requires only a JSON object with `v` equal to the number 1 and `kind` a string. Keep its other fields unchanged. Apply query filters only to qualifying records.
- Combine all supplied filters: exact run, present job starting with the requested prefix, membership in the kind list (empty matches none) and timestamp not lexically below the supplied date's ISO string.

## save-run

- Create the resolved project state with its standard scratch ignore rules, then the same ledger directory as for reads. Use synchronous UTF-8 appends of one JSON entry plus LF. Name the file `<UTC run start ISO>-<run>-p<pid>.jsonl`, replacing colons and dots in the timestamp with hyphens.
- Announce the first start before checking the project or opening the file. Require project recognition exactly when the resolved destination equals the resolved run default, regardless of routing source. Until recognized, create no scratch directory or ignore file and leave existing files untouched. Recheck a deferred default on every write, including end. When it qualifies, the on-disk start gets a fresh timestamp and another sequence number without a second announcement or replay.
- For each subsequent entry, attempt storage before delivery. On storage failure warn once and disable further writes for this project and run. Use the `Error` message or string conversion as `<reason>`.
- Open warning: `turri's ledger for <project> cannot be written: <reason>`
- Later append warning: `turri's ledger for <project> cannot be written, and is not from now on: <reason>`

## limit-history

- Read project `ledger-keep` at opening, defaulting to 100 MiB if missing or unreadable. Tidy an existing directory even for a nonpositive budget, but open no new file in that case.
- Count only `.jsonl` and `.jsonl.gz` files. Protect a plain file if its name lacks the suffix `-p(\d+)\.jsonl`, the pid is this process's, or signal 0 to that pid succeeds or returns `EPERM`. Never protect compressed files.
- In filename order, gzip unprotected plain files to the same path plus `.gz`, replacing any destination. Delete the original only after successful compression.
- Re-list the files and count actual bytes, including protected files. A failed size lookup counts as zero. Delete unprotected files in filename order until total bytes are at most `budget × 1048576` or none remain.
- Ignore individual compression and deletion failures. Subtract only successfully deleted files.

## start-debug-log

- Use `debug` under project scratch. For a resolved working directory inside `plain_modules`, choose the enclosing project. For one containing `plain_modules`, use that directory. Otherwise use its build scratch, with the configured owner or beside the build. Check debug mode against the project root of the original working directory.
- Create `<UTC ISO>-<label>.log` exclusively, replacing timestamp colons and dots with hyphens. Replace each run outside `[A-Za-z0-9_.-]` in the label with a hyphen, strip edge hyphens, take 80 units and fall back to `agent` if empty. On collision insert `-2`, `-3`, … before `.log`.
- Register the path with the pulse. Associate the latest successful log weakly with the session without removing existing subscriptions. Report transcript stage `debug log: <file>`.
- Mask each synchronous write separately. Report activity `debug log not started: <reason>` for creation failure or `debug log stopped: <reason>` for append failure. Use the `Error` message or string conversion.
- In all log templates, braces denote substitutions, `{T}` is local `[HH:mm:ss.SSS]`, `{E}` is 24 equals signs and `\n` denotes LF. Use LF throughout, including after the last header line:

```text
turri debug log · {original label}
started   {UTC ISO}
job       {id} · {kind} · {summary}
model     {provider}/{id} · thinking {level}
cwd       {original cwd}
session   {session file}
tools     {comma-space joined tools}
```

- Without a job use `none - run from the command line, or waited on`. Without a model id use `pi's default`; a missing provider is `?`. Omit the thinking suffix for an undefined level.
- A missing session file is `not saved`. Omit the tools line when tools are undefined.
- Nonempty system prompt: `\n{E} system prompt {E}\n{text}\n`.
- Prompts, numbered from 1: `\n\n{E} prompt {number} · {T} {E}\n{text}\n`. Notes: `\n{T} {line}\n`.

## trace-response

- Format log durations below 1000 ms as `{ms}ms`, below 60 seconds as seconds with one decimal plus `s`, otherwise as `{m}m {s}s` with floored minutes and rounded remainder seconds.
- `message_update`: start each text or thinking block with `\n{T} reply\n` or `\n{T} thinking\n`. Both share one current block per session. Append deltas verbatim. At block end append truthy content only if no units streamed since the start, then LF.
- Assistant `message_end`: `\n{T} end of response · stop: {reason or unknown}{usage}\n`. For a defined error append `{T} error: {message}\n`.
- Optional usage: ` · tokens: {input} in, {output} out, {cacheRead} cache read, {cacheWrite} cache write`. A numeric total adds ` · ${total fixed to four decimals}`.
- `auto_retry_start`: `\n{T} provider retry {attempt} of {maxAttempts} in {duration}: {errorMessage}\n`.
- `auto_retry_end`: `{T} provider retry {outcome}\n`. Use `succeeded` or `gave up`, appending `: {finalError}` only on failure with a truthy final error.
- `compaction_start`: `\n{T} compacting the context ({reason})\n`.
- `compaction_end`: `{T} compaction {outcome}\n`. Use `aborted` first, otherwise `failed: {errorMessage}` for a truthy error, else `done`.
- Ignore unrelated events. On a recording exception write `\n{T} (an event could not be logged: {reason})\n`.

## trace-tools

- `tool_execution_start`: `\n{T} → #{n} {name}\n{args}`. Number starts from 1 per session.
- `tool_execution_end`: `\n{T} ← #{n} {name} {failed or done} · {duration}\n{indented result}`. Match by call id once only. Without a match omit `#{n} ` and ` · {duration}`.
- After an assistant stop of `error`, `aborted` or `length`, log each `toolCall` as `{T} (cut off, not run) → {name or a tool}\n{args}`. Missing arguments default to an empty object.
- For indentation, strip trailing LFs. Leave an empty remainder empty; otherwise prefix each line with four spaces and end with LF.
- Format object arguments in entry order as `  {key}: {value}\n`, using raw strings and compact JSON for other values. For multiline strings use `  {key}:\n{indented value}`.
- For an array, null or scalar in place of an argument object, indent its compact JSON. Undefined gives empty text.
- Join result content array parts with LF. Use string text verbatim for text parts and `[{type or unknown} content]` otherwise. Without a content array use compact JSON of the result, or empty text for undefined.
