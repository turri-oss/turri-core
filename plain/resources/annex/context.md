## route-job-activity

- Keep sink and location in independent Node `AsyncLocalStorage` scopes. Return the work result unchanged. A nested sink inherits nothing from an outer sink.
- The job is `undefined` without a sink. In `{job, project, module}`, use the sink job's id when present. For project and module independently, a null or undefined sink value falls back to the scoped location. Omit undefined fields; an empty location is `{}`.
- Forward reports synchronously without changing arguments or catching exceptions. Pass even an undefined spec and both `now` arguments (label and options). Only `note`, `agent`, `spec` and `specConflict` are optional callbacks.

## scope-stop-signals

- Keep the work `AbortSignal` or `undefined` in a separate `AsyncLocalStorage` scope. Consult it only when there is no sink.
- The signal-free proxy preserves the receiver for property reads and returns nonfunctions unchanged. Each function access yields a new wrapper that invokes the function on the original object with all arguments and an undefined work signal.
- `JobStoppedError` extends `Error` with name `JobStoppedError` and message `Stopped on request.`

## track-chat

- Share one Node `AsyncLocalStorage` at `globalThis[Symbol.for("turri.chat-scope")]`, creating it only if null or undefined.
- Keep the chat by reference and return the callback result unchanged. Outside a chat, return `undefined`.

## identify-client

- Keep the registered client by reference across the module. Clear it with `undefined`.
- Report `{name, version, git_commit: commit ?? null, git_dirty: changed ?? null}` regardless of mode. Without a client, report `name: "@turri-dev/core"` and the system library's core identity fields.

## summarize-agents

- Update the first tally with the same label in place, or append a tally with zero counts and usage. Add turns and compactions, treating absent counts as zero. Replace the model only when defined.
- Supplied usage replaces the tally's usage with a new sum for each of `input`, `output`, `cacheRead`, `cacheWrite` and `cost`.
- Total tokens = `input + output + cacheRead + cacheWrite`. Missing usage or zero tokens gives an empty string. At 1,000,000 or more, show millions with `M`; at 1,000 or more below that, show thousands with `k`. Use one decimal place for either scale, otherwise the unscaled number.
- Format usage as `<size> tok`. Append ` · $<cost>` with two decimals only for positive cost.
- In tally order, join label, `<n> turn[s]`, positive `<n> compaction[s]`, nonempty usage and defined model with ` · `. Use singular only for 1.

## report-model-events

- Deliver synchronously in module-wide subscription order, once per listener identity. Unsubscribing removes that listener. Ignore synchronous listener exceptions.
- With a current job id, give each listener a fresh shallow copy with `job` set to that id. Otherwise pass the original record.
- For incident messages use `role ?? label ?? "an agent"` for `<who>` and ` (<model>)` for `<suffix>` unless the model is undefined, when the suffix is empty. Seconds = `Math.round((waitMs ?? 0) / 1000)`.
- `provider_retry`: `The model provider failed<suffix>: <error> - trying <who>'s request again in <seconds>s (<attempt> of <of>).` Keep the first 160 UTF-16 units of the error, defaulting to empty. Missing attempt or of prints `undefined`.
- `provider_stall`: `The model provider has sent nothing back to <who><suffix> for <duration> - still waiting.` Below 60 seconds use `<seconds>s`; otherwise use `<floor(seconds/60)>m` and append ` <seconds%60>s` only for a nonzero remainder.
- All other kinds yield `undefined`.

## describe-work

- Use `module <module>` when `funcId` is undefined, otherwise `functional spec <module>:<funcId>`.
- Except for conflict lists, consider only string arguments. Use the first defined choice, defaulting to empty. Remove all matches of this pattern from each string argument:

```regex
/(?:(?:\/|~\/)(?:[^\s'"`/]+\/)*|(?<![\w.-]))plain_modules\//g
```

- Clipping collapses whitespace runs to one space and trims both ends. Above 60 UTF-16 units, keep 59 and append `…`. Trim trailing whitespace on argument-bearing lines except `bash`.
- `write`, `edit`: `✎ <name> <path>`.
- `read`: `○ read <path>`.
- `ls`, `find`, `grep`: `⌕ <name> <clip(pattern ?? path)>`.
- `web_search`, `web_fetch`: `⇢ <name> <clip(query ?? url)>`.
- `bash`: `$ <clip(command)>`.
- `run_unit_tests`: `▶ unit tests: the project's script`.
- `run_conformance_tests`: `▶ conformance tests: the project's script`.
- `read_output`: `○ read_output`.
- `my_diff`: `± my_diff`.
- `update_notes`: `✐ update_notes`.
- `report_memento_gap`: `? memento gap: <question>`.
- `copy_resource`: `⎘ copy_resource <path ?? to>`.
- `can_it_fail`: `? can_it_fail`.
- `report_spec_conflict`: `? memento conflict: <functional_specs>`. Convert array entries to strings and join with ` & ` without path shortening. Non-arrays give empty text.
- Names starting with `submit_`: `✓ <name>`. All others: `• <name>`.
- Prefix every result line with two spaces. For either test tool, numeric `details.exitCode` gives `✓ passing` for zero or `✗ failing (exit <code>)` otherwise. Without a numeric code return `undefined`, regardless of the error flag.
- Other tools give `✗ <name> failed` on error and `undefined` otherwise.

## mask-secrets

- Register values of at least four UTF-16 units module-wide in three forms: raw, `encodeURIComponent` and that encoding with every `%20` replaced by `+`. Re-registering a form changes its name without changing its place among equal lengths. The direct test-only reset clears all registrations.
- Replace all literal occurrences with `[<name>]` in descending form length, breaking ties by registration order. Later replacements also apply inside earlier replacements.
- Each stream keeps its own suffix. With no registered forms or pending text, forward the original buffer unchanged. Otherwise mask the retained suffix plus the incoming buffer decoded independently as UTF-8.
- Retain the last `max(0, longest registered form length − 1)` UTF-16 units of the masked text. Emit only a nonempty prefix as a UTF-8 buffer. At end, mask and emit any retained suffix and clear it.

## mask-tool-output

- Wrap a shallow copy of each tool. Execute on the original tool with id, parameters, signal, wrapped update callback (undefined if absent) and context. Await the final result.
- Use current registrations for each update and final result. Preserve result identity without registrations or unless the result is an object with an array `content`.
- Otherwise shallow-copy the result and content array. Copy only parts of type `text` with string `text`, masking that field alone.
- Rethrow the original exception. Change only the message of an `Error` instance, masking it in place.

## clean-pulse-files

- Track distinct paths per job id across the module. An undefined job argument defaults to the current job id. Forget the job's paths before checking project debug mode.
- Outside debug mode, remove tracked paths first. Consider only lanes with `<lane>/code`.
- When the lane basename matches the module, remove `tmp/<basename>` and `memento/<basename>` under the lane's project modules scratch directory. For other lanes remove `node_modules`, `.venv` and `venv` under `<lane>/code`.
- Force synchronous recursive removal and ignore failures separately for each path.
