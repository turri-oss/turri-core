## :Project:

Check emitted SDK declarations against the project interface in their declaring modules. In particular, attach the full JSDoc directly to `ChatRecord`, `CheckedFunctionalSpec`, `ScriptKind`, `configLines` and `overriddenBy`, not to imports, file headers or helpers. The second parameter of `overriddenBy` is `text`.

## locate-settings

- Use trimmed `TURRI_HOME` or, when blank or unset, `.turri` in the user's home directory. Both `AGENTS.md` and `config.turri.yaml` live there. In the displayed global settings path, abbreviate the user's home directory as `~`.
- Current names are `config.turri.yaml` and `config.turri.<name>.yaml`. Legacy names are `config.yaml` and `config.<name>.yaml`, excluding legacy module names matching `^turri(?:\.|$)`. Module names match `(.+)`, including dots.
- Use legacy names only when at least one exists and no current name exists. Settings are present if the current project path exists, any module settings exist or legacy names are active.
- List only existing active names, regardless of file type. Return resolved absolute paths and bare module names separately, each in JavaScript default sort order. A failed directory listing supplies no names.
- Return copies of directory inventories. Reuse an inventory only for the same root with unchanged directory modification time strictly earlier than the previous read time minus 1,000 ms. Keep at most 64 roots, evicting the earliest insertion first.

## migrate-settings

- In legacy mode, copy the project file first if requested and present, then the module files in sorted order. Leave originals intact and propagate copy errors.
- Check current files in directory order once per resolved root per process and again after copying. Retain successful renames across checks.
- Only names matching `^config\.turri(\.[^.]+)?\.yaml$` qualify. In a YAML mapping with `release-after-pulse` but no `launch-after-pulse`, rename only the first literal key matching `^release-after-pulse(?=[ \t]*:)` at the start of a line. Preserve all other text. Ignore failures to read, parse or write the rename.

## model-choices

- Trim the whole string. Only a final colon followed by exactly `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` separates thinking from the identifier. `:high` has no identifier. Missing or blank input gives an empty choice.
- Format as the identifier with an optional `:level`, keeping the colon even without an identifier. Return `undefined` for neither part. Identifier-only choices omit thinking.
- With no local choice, return the inherited choice unchanged. Otherwise inherit missing parts independently and omit undefined parts.
- In YAML, blank strings count as absent. For a non-null, non-array object, take the first trimmed nonblank string from `model`, `name`, `ref` without splitting its suffix. Accept an exact level from `thinking` separately. Neither part means no choice.

## resolve-models

- Direct lookups accept only `harness-model`, `coding-model`, `judge-model` and exact `models.<role>` or `models.default` keys. Exclude turn limits and ignore limit-only entries for model selection.
- Return all three effective keys, even when undefined. Resolve each part independently, first defined value winning:
  - Harness: `models.chat`, then `harness-model`.
  - Coding: `models.coding`, `coding-model`, `models.default`, then effective harness.
  - Judge: `judge-model`, `models.default`, then only the effective coding identifier.
- The coding role has no separate override. The debugger uses only its own choice. Chat, sentinel and planner require their own choice and inherit missing parts from `models.chat`, then `harness-model`. Other roles use their own choice, then `judge-model` for test-reviewer only, then `models.default`.
- Publish thinking defaults separately, without applying them during resolution: `low` for coding, conformance and launch; `medium` for reviewer, test-reviewer, arbiter, debugger, planner and diagnosis.
- In `models`, replace every underscore in role names with a hyphen. Keep only declared roles and `default` with a choice or limit. Read `turn-limit`, falling back to `turn_limit` for null or missing values. Omit an empty result.
- Use the first defined limit for the named role, `default` or the top level, including zero. Return seconds × 1,000 or `undefined` if none applies.

## read-settings-file

- Load UTF-8 YAML with js-yaml. Only a non-null, non-array object is a mapping. Return an empty snapshot for missing, unreadable, invalid, empty, null or non-mapping input. For a mapping, return every schema property, including undefined values.
- Replace all underscores in top-level keys with hyphens; the last spelling wins. Fall back from `coding-model` to `model`.
- For module, directory and script paths, accept only trimmed nonblank strings. Accept only actual booleans for switches, plus exact `ask` for `sentinel`. Accept exactly `copy` or `in-place` for `testing-scripts-run-on`, and `auto` or `module` for `pulse-mode`.
- For `compact-at` accept numeric zero or an integer of at least 1,000; missing or invalid values give `undefined`. Require integers of at least 1 for `parallel-jobs`, `max-specs-per-pulse` and `max-lines-per-pulse`, and 0 for `ledger-keep` and `cache-keep`.
- Require a finite positive number for `command-timeout`. Accept finite nonnegative turn limits and round to the nearest integer, ties toward positive infinity.
- From a `rules-off` array keep strings verbatim. From a `toolchains` array keep trimmed nonblank strings, returning `[]` even when none survive. An absent or non-array value yields `undefined`. Apply the trimming rule to `agent-env.files` and `agent-env.vars`, also accepting a single string for either. Include both environment lists only if at least one is nonempty.
- In `experimental`, return only literal booleans for `minimal`, `agent-testing` (typed `agentTesting`) and `memento-search` (typed `mementoSearch`); if none is valid return `undefined`. For raw and typed mapping reads, discard `minimal-harness` and `minimal-chat`; only if `minimal` is absent and at least one former value is boolean, supply their boolean OR. This affects nested edits and inspection, not the bytes read.
- Return a deep copy on every read. Cache only regular files by supplied path, requiring unchanged size, modification time in milliseconds and inode. Apply the directory inventory's age and eviction rules to this separate 64-entry cache.

## select-settings-module

- Use the memento's enclosing project and strip a final `.plain` from its own name. Skip base discovery if there are no settings files.
- Read only leading UTF-8 frontmatter matching `^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)` with js-yaml. Accept `base` as a string or array of strings, trimming and dropping blanks. Ignore imports.
- List bases depth first, parent before descendants, once per basename without `.plain`, including missing bases. Look up the unshortened trimmed reference plus `.plain` in the original template directory order. Use the first existing path; an error ends only that branch.
- Prefer the module's own settings, then the sole configured base. Report competing bases by active filename in discovery order.
- Asynchronous pin scopes nest and restore the prior scope on exit. A scope may have no raw pin. A pin takes effect only with a matching module file in the queried root. Never use discovery inside a scope, even without an effective pin.

## session-settings

- Register overrides by resolved root. Replace the entire entry with a shallow copy excluding undefined properties; an empty entry removes the registration.
- Use the first registered root for which the relative path is empty or is neither absolute nor prefixed by `..`. Return an empty object without a match.
- Overrides replace whole properties except `experimental`, which overlays just the supplied flags. Drop a property from the matched root, removing the registration if empty. For `dropConfigOverride(folder, 'experimental', experiment)` drop only the named flag (`minimal`, `agentTesting` or `mementoSearch`); remove the group when empty. The caller releases the corresponding override on an explicit project edit, not a module edit; the file writer alone clears none.

## layer-settings

- Migrate before layering. Ignore global `module`, `build-into` and `capture-from`. If no defined global value remains, keep the project snapshot unchanged. Otherwise omit undefined properties from the merged result.
- Read the named module directly. Exclude `module`, `build-into`, `capture-from`, `harness-model`, `parallel-jobs`, `rules-off`, `compact-at`, `ledger-keep`, `debug`, `cache-keep` and the entire `models.chat` entry from its contribution.
- Defined higher-layer values win. Replace the harness choice as a whole; merge coding and judge choices by part. Merge `models` by role and part, including limits. A module supplying only excluded chat settings over absent `models` leaves an empty mapping.
- When both layers supply `toolchains` or either environment list, combine each list separately, keeping first occurrences in lower-layer-first order. Apply session replacements last. At each layer merge `experimental` by flag, not as a block. Keep false and numeric zero as defined overrides; do not materialise absent defaults in the snapshot. Empty toolchains do not clear inherited entries. `agentTestingFor` is true only for effective `experimental.agentTesting === true`.
- For memento settings, fall back to project settings only on module selection errors. Resolve `test-dir` or `tests` against the enclosing project of the absolute memento path. Default cache retention is 4,096 MB.

## runtime-settings

- Skills default to the effective harness choice. Include the thinking suffix when formatting the selected model. Use the pinned module for skill and project timeout settings.
- A nonblank `TURRI_COMMAND_TIMEOUT` takes priority if JavaScript numeric conversion gives a finite positive number. Otherwise use `command-timeout` from layered settings, or the global file alone without a root. Default to 120 seconds. Return seconds × 1,000.
- Trim and lowercase `TURRI_DEBUG`. A nonblank value is false only for `0` or `false`. Otherwise require `debug` to be exactly true in the unpinned project settings; return false on error.

## diagnose-settings

- Check readable regular files only. Report the global problem first, replacing its filename in the message with `the global <shown path>`. Then check sorted names matching `^config\.turri(\.[^.]+)?\.yaml$`, including `config.yaml` only in legacy mode. Never diagnose legacy module files in this scan.
- Empty and null documents are valid. Other non-mappings have a distinct problem. For YAML errors use the basename and, when the parser supplies a numeric line, its one-based line number.
- For `duplicated mapping key`, name the key captured by `^\s*([\w.-]+)\s*:` on that line, otherwise use the generic key wording. For other errors prefer the parser reason, then the first message line, then the stringified error.
- Join reasons with `; ` before the catalogue refusal suffix. Return `undefined` when there are no problems.

## guard-settings-edit

- Guard basenames matching `^config\.turri(\.[^/\\]+)?\.yaml$`, including dotted module names. Compare proposed text with the supplied original or the file on disk. Treat read errors as absence.
- Refuse broken text only when the original was absent or valid. For post-edit checks, keep the exact UTF-8 original and ignore missing or unchanged results. On refusal restore the original, or forcibly remove a newly created file.

## recover-chat-model

- For a valid project file return the formatted effective harness model, or an empty object if absent. For a broken file always include the problem, omit an absent `modelId` and never inherit global settings.
- Split on LF or CRLF. Recognize top-level keys with `^([A-Za-z_][\w.-]*)\s*:` and replace underscores with hyphens. Retain only `harness-model` and `models`, including following blank, comment and indented lines up to the next key or line matching `^[^\s#]`.
- An unreadable file, repeated normalized retained key or invalid or non-mapping retained fragment prevents recovery even from session settings. An empty fragment is allowed.
- Normalize the parsed fragment's keys and apply session overrides to those two settings alone. Return the formatted effective harness choice when available.

## settings-banner

- Use catalogue wording in four groups: broken files in problem order, cumulative successful renames, obsolete keys beside replacements, then unknown keys.
- For broken current module files extract the name with `^config\.turri\.(.+)\.yaml$` and use module fallback wording. For other problems, including global ones, choose chat recovery wording according to model availability.
- For the last two groups inspect only sorted mappings with filenames matching `^config\.turri(\.[^.]+)?\.yaml$`. Compare literal key spellings against schema keys, `model`, `turn_limit` and the rename table's names.
- Group unknown keys into one notice per file in mapping order, using the matching singular or plural wording.

## settings-catalogue

- Preserve catalogue entries in regeneration, testing and folders, planning, agents, then retention order. Follow with paired model and turn-limit entries for `default`, then each role in schema order.
- Of the role entries, only the chat model is project-only and immediate. All others take effect next pulse.
- Rule options default to an empty list. All returned settings, including role settings, and their options are independent of earlier and later results and of input arrays. The host supplies bundled rule names from the package's `genome/rules`.
- For lookup, trim, lowercase and replace every underscore with a hyphen. Use the catalogue hint for the value kind, showing options only when nonempty and number examples when supplied.

## parse-setting-input

- Trim input. Reject blank input. Treat `unset`, `default`, `none` and `-` case-insensitively as removal for every kind, including paths. Otherwise retain trimmed paths unchanged.
- Accept `true`, `yes`, `on` for true and `false`, `no`, `off` for false. Match lowercased choices exactly against options, converting `true` and `false` to booleans.
- Use JavaScript numeric conversion and require an integer at least the stated minimum or zero if unspecified. For `compact-at` alone, accept zero in addition to the minimum range; use `invalidCompact` for errors. Examples do not restrict values.
- Split lists at commas, trim items, discard blanks and keep duplicates. With nonempty options reject all unknown items in one error.
- For models, report an unrecognized final colon suffix before other errors unless it contains `/`, consists entirely of digits or the complete input is a known model. Require `/` in the parsed identifier and, when a lookup is supplied, require that identifier to be known. Return the original trimmed input.

## inspect-setting

- Treat invalid or non-mapping YAML as empty. Match the top-level key literally and read only the first child for nested keys other than `models`.
- For a role, parse a string choice or copy the mapping. Read `turn-limit` before `turn_limit`; for model display use only string `model` and `thinking` parts.
- Display `undefined` as empty text and objects as model choices with optional thinking suffix. For other values trim the inline js-yaml dump with `flowLevel: 0` and `lineWidth: -1`.
- Canonicalize typed lookup keys. Report `not-found` before `refused`; refuse global scope combined with a module target or the `module` setting. Undefined counts as absent. Null also counts as absent except for a present `compact-at`.
- Raw `compact-at` retains the YAML value and type. For typed inspection only, require numeric zero or an integer at least 1000, without coercion. Report any other present value through the same `config-invalid` file, key, value and expected-input diagnostic as a wrong kind.
- For other settings require an actual boolean, a finite number without minimum or integer checks, a string path, or a string list accepting one string as a singleton. Match string or boolean choices by their string form and return the original value. Display string or object model values, treating empty display as absent.
- For a wrong kind report `config-invalid` with the current filename even in legacy mode, or the displayed global path for global scope.

## edit-settings-text

- Use LF boundaries. A block starts at the first literal `key:` in column zero and ends at the last indented content before the next unindented content. Ignore blank and comment lines when finding the boundary.
- Replace or remove that block. For a single-line replacement of a single line, preserve the trailing comment matching `\s+#.*$` after excluding simple quoted spans.
- Insert a missing key after the first example matching `^#\s?key:` and its consecutive `^#\s{2,}\S` lines. Otherwise append with LF separators and a final LF.
- Use inline YAML for top-level values. For nested edits retain siblings from the parent mapping or start empty. Change only the first child outside `models`; remove an empty parent. Dump nested mappings with js-yaml `flowLevel: 2`, `lineWidth: -1` and trailing whitespace removed.
- Edit a role's model and thinking together or its limit alone. A limit edit clears `turn_limit`. Retain only string model and thinking parts plus an optional canonical `turn-limit` in the edited role. Without a limit use the compact choice string; remove an empty role.

## clean-settings-text

- Leave unparseable and non-mapping text unchanged. Use the banner's literal set of known keys.
- Rename the first matching obsolete key line, or remove its block if the replacement is present. Remove unknown blocks in original key order.
- Include contiguous preceding column-zero `#` lines in each removal. Include one preceding empty line when the block ends at EOF or before an empty line.

## persist-settings

- Read UTF-8 text from the active filename. Missing files read as empty. Suppress global and module read errors but propagate errors for an existing project path.
- Adopt legacy settings before project or module writes. For global writes create parent directories recursively without migration.
- Write the edited UTF-8 text to the current filename and return it without validation, an edit guard or clearing overrides.

## setting-overrides

- Count defined raw values. In the supplied text, `models.chat` overrides `harness-model` and `models.coding` overrides `coding-model`.
- For a global edit outside the global folder, compare resolved folders and check the project's same key, then its overriding role. Skip this project check for `agent-env.files`, `agent-env.vars` and `toolchains`.
- Unless the setting is project-only, the edit targets a module or the global edit is in the global folder, report every matching module in sorted order. For `experimental.minimal`, `experimental.agent-testing` and `experimental.memento-search`, match and report the full dotted key for both project and module notices. Use the normalised individual flag (including former minimal switches); false counts, an absent flag does not. For all other module notices match the top-level key even for a different child or an additive setting.

## setting-options

- Offer regular root `*.plain` files for modules. For directories omit dot-prefixed names, `plain_modules` and `node_modules`. Add `tests` for `test-dir` and remove duplicates.
- Offer script files from the root and `test_scripts/` ending in `.sh` or `.ps1`. Require the prefix `run_unittests` for unit tests, `run_conformance_tests` for conformance tests and `prepare_environment` otherwise.
- Accept dotenv entries matching `^\.env(\..+)?$` without checking file type. Use project-relative names in JavaScript default sort order. A failed listing contributes nothing; the `tests` fallback still applies.

## render-starter-settings

- Use the catalogue's default model set and exact starter wording. `DEFAULTS.compactAt` is 0. Join lines with LF and include a final LF. For a supplied pair without a strong model, use the harness identifier for strong-model examples.
- Default to the operating system's available parallelism for the core count. Set parallel jobs to `min(4, max(1, floor(cores / 2)))`.
- Use `medium` for the harness and `low` for coding. Pad both setting lines before their comments to `max(46, longer line length + 2)`. Pad role examples to width 72 with at least one space before the comment.
- Resolve the global pair from the global file alone. Return identifiers without levels, or `undefined` on failure or if either identifier is missing.

## write-starter-settings

- Use the global folder or resolved project folder. Create parent directories for global writes or when either path option is supplied. Otherwise adopt only legacy module files.
- Reuse a present file unless forced. Replace the first literal top-level line for each model and its immediately following lines matching `^\s+\S`. Prepend missing model lines in harness, coding order.
- For a fresh project file, including forced replacement, take settings from a `config.yaml` mapping. Normalize underscores, skip nullish values and `harness-model`, `coding-model`, `model`. Report carried entries in source mapping order, not schema or output order; render them in their starter slots using block YAML for mappings. Report unknown keys separately in their original spellings.
- Replace differing defined `models.chat` and `models.coding` choices with `<harness>:medium` and `<coding>:low`, including the levels even where absent or different before. Preserve limits and leave limit-only entries alone. This explicit reselection is distinct from ordinary model resolution.
- After either reuse or starter creation, with `modelsFromGlobal` on a project, replace each complete top-level model setting (including block children) with the catalogue's `globalComment` using the key and displayed global file path, not the commented-out selection. Do not comment out roles.
- For project paths apply `capture-from` before `build-into`. Replace the first `# key:` example line with the raw setting or use the normal text edit if absent. Ignore both options globally.
- Return all report fields, including undefined path options.

## project-paths
- Use native paths without resolving symlinks. A path is inside a root if its relative path is empty or is neither absolute nor `..` nor prefixed by `..` followed by the native separator. Slash form replaces only native separators with `/`.
- Resolve the file before displaying it relative to the project. Search from its parent through the filesystem root for the nearest `config.yaml`, `plain_modules` or directory entry matching `^config\..+\.yaml$`. A failed listing gives no match. Default to the file's parent.
- Join `plain_modules/<name>/code` to the supplied working directory, defaulting to the process working directory. Under an explicit modules root use `<name>/code` and `<name>/tests`. Launches go in `<project>/dist/<name>`.
- Use `.turri.json`, `.turri-notes.md`, `.turri-base.json`, `.turri-codemap.json`, `.turri-take-out.json` and `.plaingit` for the record, notes, base, code map, removal record and Git history respectively.

## locate-state
- In the resolved project, read the first existing file of `config.turri.yaml`, `config.yaml` directly with js-yaml. Only a nonblank string under `build-into` counts. Trim it and resolve it against the project. Cache by filename and modification time in milliseconds. Stat, read or parse failure means no target.
- Keep `.turri` in the project unless the target is a strict ancestor. In that case migrate to `<target>/.turri` once per project and target pair and reuse the result.
- Rename the whole directory if the destination is absent. Otherwise move only missing immediate entries by rename. Remove the source recursively if empty or left with only `.gitignore`.
- Stop silently on migration error. Use the original state if its `build-into` entry remains.

## prepare-scratch
- The last `plain_modules` component of a resolved path takes precedence. Its parent is the project root; module scratch is `.turri` inside that `plain_modules` directory and project scratch is the project's state directory.
- Otherwise the longest registered code path containing the input supplies the project and its project state for both scratch locations.
- For a build-folder argument only, with neither match, the resolved input is the project root, its `.turri` is module scratch and its parent's project state is project scratch.
- Sessions use `sessions` under project scratch calculated for `<project>/plain_modules`. Skill runs use `runs/<skill>` directly under project state.
- Create requested directories recursively without a containment check and return the supplied path unchanged. Install the catalogue's standard scratch `.gitignore` only when absent or exactly `*\n` or `*\n!skills/\n!skills/**\n`.

## discover-project
- Resolve the start path. For discovery, a definite project has `plain_modules` or a listing containing `config.turri.yaml` or a name matching `^config\.turri\..+\.yaml$`. Legacy settings alone do not qualify.
- Prefer a definite `plain` child (`plain-folder`), then the start itself (`project`). Search parents nearest first, excluding home and the filesystem root. At each parent prefer the parent itself (`project`), then its definite `plain` child if the start lies in that child's codebase (`built-into`).
- Resolve the first nonempty setting of `build-into`, `capture-from` against the project. Return the codebase with `buildsInto` true for a build and false for capture. Omit both fields on failure or if neither qualifies.
- Failing those matches, accept a direct regular `.plain` file in the `plain` child first, then in the start, with the corresponding local discovery label.
- Return `none` at the start for home or its ancestors, the filesystem root, a non-directory, a start without visible entries or a `plain` child with visible entries. Ignore dot entries for visibility. Failed listings count as empty or no match, including a file named `plain` in place of a directory.
- Otherwise propose `set-up` in the `plain` child with the start as codebase and `buildsInto` false. Discovery writes nothing.

## open-project
- For `none`, prefer the occupied-child notice when both the start and its `plain` directory have visible entries. Otherwise give only the in-place warning if requested, or no note.
- For `set-up`, use the default model set with global inheritance, `capture-from: ..` and, only for an explicit in-place request, `build-into: ..`. Append the global login hint only after successful setup without global models.
- On setup failure return only the resolved start, `none` and the failure note with the trimmed error message.
- For existing projects join the location and switch notices in that order with one space, omitting an empty note. Give no location notice for `project`. Show descendant projects relative to the start. For a child project whose codebase equals the start, call that codebase `it`.
- Apply opening options after setup or any switch attempt, only when `config.turri.yaml` exists. Write explicit `capture-conformance` first. If false, reread settings and turn off `conformance-tests` if enabled. Write explicit `pulse-mode` last. Stop silently on the first settings error.

## switch-in-place
- Switch only an existing project with an explicit true request and no build target. Reread `capture-from`; a read failure counts as absent. Explain a missing capture without changing the location.
- Refuse the switch if any non-dot entry of `plain_modules` has an existing `code` child. List those names in directory order, separated by `, `, with singular wording for one.
- Otherwise write the capture string unchanged to `build-into` without validating the target. Report the switch with the resolved codebase and `buildsInto` true. On write failure retain the original location and include the untrimmed error message.

## register-build-place
- Read project settings at the resolved project path. An undefined `build-into` or a read error returns no place without removing earlier registrations.
- Register by resolved code path for the life of the process, replacing any registration at that path. Build state is `build-into` under project state. Attempt to install the scratch ignore rules once per project, even if the attempt fails.
- For exact lookups prefer a resolved code match over the first matching tests path, including provisional tests. Redirect records to `code` or `tests` under build state respectively. Otherwise leave the input record path unchanged and default tests to `tests` beside the input code directory.
- For containment use the longest enclosing registered code path, including the target itself and any tests or project paths inside it.

## remember-build-place
- Reread `place.json` under build state as UTF-8 JSON for registration, each update and each last-module lookup. Invalid or unreadable data counts as empty. Retain `tests` only for strings nonblank after trimming, preserving the original string, and `top` only for strings other than `""`.
- Update one key without losing the other. Create build state recursively and write two-space-indented JSON with a trailing LF.
- Store a supplied tests path in slash form. Resolve it against the code directory, mark it chosen on the supplied place immediately and return the resolved path without validation.
- On registration accept a saved tests path only if it resolves strictly inside the code directory, regardless of existence. Otherwise use `tests` under build state and mark it unchosen.

## check-build-place
- Build and capture match only when both settings are nonempty and resolve to the same path. A configuration read error gives no match.
- Register the target before diagnosis and reread project settings. With no registered target return no diagnosis.
- Report only the first problem: missing target, non-directory target, defined `base-folder` unless build and capture match, then modules already built separately using the `switch-in-place` listing rule. Return no diagnosis if clear.

## locate-histories
- Prefix Git commands with `-c core.autocrlf=false`. History existence depends only on the Git directory's existence.
- By default the work tree is the resolved parent, the Git directory its `.plaingit` and the scope the input basename. Exclude nothing unless the parent is registered build state, in which case exclude `/history/`, `/place.json` and `/work-under-way`. This rule includes provisional tests.
- For exact registered code or chosen tests, use `history` under build state with the code directory as work tree. Code has empty scope; tests use their slash-relative path from code. Exclude `/.git/` first, then `/<relative project>/` only for a project strictly inside code.
- Identify a build history by both its registered work tree and exact Git directory. List the folder's history first and its record's history only if the Git directories differ.
- Empty scope leaves file paths unchanged, uses `.` as pathspec and `<commit>^{tree}` as tree reference. Otherwise join files under the scope with POSIX paths, use the scope as pathspec and `<commit>:<scope>` as tree reference.
- The codebase directory is the resolved code directory for registered code, otherwise the resolved parent. A codebase history lookup uses the registered code history or, by default, the supplied directory unchanged as work tree with `.plaingit`, scope `code` and no exclusions.
- Label registered code and tests with the code directory's basename. Otherwise use the resolved parent's basename.

## mark-history-work
- In an existing Git directory write `turri-work-under-way` as an ISO timestamp followed by LF.
- Recognize that marker and, only for registered code history, the legacy `work-under-way` under build state. Force-remove both applicable markers when clearing work.

## isolate-build-place
- Consider registered code directories in registration order when any agent root contains the code directory or lies inside it. Project access requires at least one root at or below that project.
- Without project access, close the project and then its state directory, each only if strictly inside code. Normally report the code directory's `.git` as read-only.
- The first seal on an exact registered code directory covers `.git` followed by the supplied absolute paths unchanged. For agents without project access report these as sealed instead of reporting `.git` as read-only. Project agents retain read-only repository access.
- Nested seals and seals on unregistered directories return inert releases. The original release removes the seal for that code path. Deduplicate each reported list in first-seen order.
- For an exact registered code directory, list as non-code the paths closed for that root followed by its chosen tests directory, if any. Otherwise return an empty list.

## resolve-seed-folder
- Use the memento's effective settings for `base-folder` and project settings for the build and capture comparison. Return no seed when unspecified or building into the capture source. Otherwise preserve the configured name and resolve it against the nearest project without checking existence.
- Give no diagnostic for an unspecified seed or an existing directory. Distinguish a missing path from an existing non-directory. Use the catalogue's recovery text, error name `MissingBaseFolderError` and the supplied `moduleName`.

## list-seed-files
- Use Git when `git -C <folder> rev-parse --is-inside-work-tree` exits zero with trimmed output `true`. List with `git -C <folder> ls-files -z --cached --others --exclude-standard -- .`. Use a 256 MiB UTF-8 listing buffer synchronously and the system spawn service asynchronously.
- On success take distinct nonempty NUL-delimited names for existing files only. If either Git check or listing fails, walk the folder following symlinks and include non-directories as slash-relative paths.
- Only the fallback walk skips these names at every depth: `.git`, `node_modules`, `.venv`, `venv`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.turri`, `plain_modules`.
- Both listings omit `.turri-notes.md` only at the root and use default string sorting.

## save-chat-runs
- Store `{ "runs": [...] }` in project state's `chats.json`. An invalid read yields no runs. Keep only entries with a string `run` and an array `chats`.
- Replace all entries for the submitted run ID. Put the submission first with chats in supplied order, followed by other runs in descending locale order of `started`. Omit empty runs. Replacement alone never deletes omitted conversations.
- Unless retention is true, drop ended runs beyond the first five positions and delete all their session files. A PID is live if it is the current process, accepts signal zero or returns `EPERM` for that signal.
- Write nonempty ledgers atomically only for recognized projects, as two-space-indented JSON with a trailing LF. Force-remove an empty ledger even outside a project. Ignore write and deletion errors.

## resume-chat-run
- Consider all runs in descending locale order of `started`, skipping live PIDs. Return the first run with surviving chats, or no run. Preserve chat order and filter solely by session path existence. Leave disk unchanged.

## forget-chats
- Adoption removes every record matching the run ID without deleting conversations. An undefined closed chat changes nothing.
- Closing a chat removes all matching chat IDs only from the named run. Drop all empty runs and save the ledger before deleting the supplied session file, even if nothing matched.
- For both closing and direct removal, force-delete the file best effort unless retention is true. Retention protects only the file.

## collect-agent-guidance
- In each resolved folder prefer `AGENTS.override.md`, then `AGENTS.md`, then `AGENTS.MD`. Take the first regular UTF-8 file nonempty after removing a leading BOM and trimming. Skip errors and return the candidate path, not its canonical path.
- Use the project root calculation from `prepare-scratch`, not an upward search. Start with project guidance. For a recognized project add nonblank `build-into`, `capture-from` and `base-folder` directories in that order, resolved against the project. On settings failure keep only the project.
- For subagents take the working directory's project list, its own guidance, then the optional writes directory's project list. For each read folder add its own guidance, its project list and guidance at the nearest ancestor containing a `.git` entry, starting with the folder itself. Stop before home but check the filesystem root if reached.
- Keep the first occurrence by either canonical path or trimmed content. Fall back to the resolved path if canonicalization fails. Only retained entries count toward later duplicates.

## render-agent-guidance
- Return empty text for no files. Otherwise use the shared `agents-guidance` prompt with coding mode enabled only for literal true.
- Render each file unescaped as `<agents-md path="PATH">\nCONTENT\n</agents-md>` in supplied order, separated by two LFs.

## inspect-project-stack
- Take direct entries ending in `.plain` in directory order. A failed listing yields none. Parse each basename with resolved template directories, allowing no functional specs. Skip failures and retain the parser's module name and implementation-requirement Markdown items, including imports.
- Scope the synchronous parse cache to the inspection. Yield before each file in asynchronous inspection.
- Join each module's requirements with LF for system stack detection and compare the resulting needs against command and JDK availability. Default to the system PATH and the corresponding synchronous or asynchronous system JDK and version probes.
- Check the JDK lazily once for synchronous reports. For asynchronous reports check once up front only if Java is needed and on PATH.
- Probe versions sequentially only for pinned needs with at least one available command. Reuse each toolchain's result, including an unknown version. Unknown versions do not count as outdated.

## recognize-project-errors

- `TurriError` extends `Error` and has the name `TurriError`. Its prototype carries `Symbol.for('turri.error')` with value `true`, nonenumerable, nonwritable and nonconfigurable.
- Recognition accepts any non-null object, not a function, whose own or inherited marker is strictly `true`. A supplied code must match by strict equality.
- Include the cause only when defined. Keep the original testing steps by reference regardless of the error code.

## resolve-build-chain

- Use one template search path for the whole chain, resolved from the target and the extra directories. The first directory containing `<base>.plain` wins. Parse by basename with the target's options only for the target and default options for ancestors.
- Order modules depth first, bases before dependents, in the parser's base order. A name on the active path is a cycle, even before duplicate suppression. Emit each name once.
- The predecessor is the last direct base visited, even if already listed, or `null` without bases. Keep functional spec ids in parser order.
- Source paths are absolute. Use the shared build destination only without an explicit build root. Otherwise use the standard module build directory under the resolved explicit or default modules root.
- Within a parse scope, reuse chains only for matching absolute source, template directories, build root, shared path and serialized options. Return fresh arrays.

## discover-project-sources

- A configured module counts only when its path exists and ends in `.plain`. Invalid configuration names no module.
- Scan the resolved project root, the configured file's directory and each directory's `template/` once each. Include sorted direct regular `.plain` files only. Treat unavailable listings as empty and unreadable frontmatter as declaring no dependencies. Normalize CRLF to LF before reading frontmatter.
- For each non-stdlib import declared by a scanned file, mark every existing match in that file's resolved template directories. Strip one leading `./` and append `.plain` to the import name.
- Include scanned files directly in an in-project `template/` as imports. Starting modules are direct root files and the configured file, excluding any with a defined `func_id`. Marked imports and files directly in `template/` count as imports instead of starting modules.
- For each newly reached in-project module, include bases by first match in that module's template directories. Ignore failed lookups.
- Follow non-stdlib imports recursively, taking the first existing match beside the importer, then in its template directories. Skip external and already collected imports, including the initial template files.
- Modules take precedence over imports on overlap. Return separate sorted copies of the two absolute path lists.
- Cache at most 16 projects by resolved root, evicting in insertion order. Validate against the configured path and ordered path, modification time and size of scanned files only. Do not cache a new result if any stat fails or any modification is less than one second old.

## order-project-modules

- Resolve supplied paths relative to the project root. Without a selection, use the discovered modules.
- Use one parse cache scope for the input list. Respect input order and each module's build chain, allowing a target without functional specs.
- If a chain fails, recursively order the bases locatable from CRLF-normalized frontmatter before the file itself. Ignore unreadable declarations and cycles on the active path.
- Count each encountered absolute path once, including unrequested dependencies, but return only requested paths.

## trace-importers

- Search sibling `.plain` entries in directory enumeration order. For a file directly in `template/`, also search the parent directory's entries afterward.
- An importer must name the exact extensionless basename in its imports and include the subject's directory in its template search path. Exclude the subject itself and candidates with unreadable metadata.
- A file is an import if it has such an importer or lies directly in `template/`. Follow importer relationships depth first, visiting each file once. Return only consumers that are not themselves imports, in encounter order.

## locate-scenario-files

- List absolute `.plain` paths recursively under the effective test directory and the module's extensionless basename. Use sorted entries at each level and skip unreadable directories and failed stats.
- Map extensionless basenames to source paths in import order followed by module order. The last match wins.
- Locate the project from the file, or as for a file inside the supplied directory. Without project markers, use the parent of the nearest `tests/` ancestor when present.
- The default root is the project's configured test directory or `tests/`. Consider additional module roots only when module configurations exist and the path is a directory, a bound file or a non-root path.
- A binding requires both `module` and `func_id` to be strings in readable frontmatter. Prefer the bound module's configured root if the path lies in that module's folder there. Otherwise use the longest containing root, then the default.
- The first directory segment below the chosen root owns the path; exclude the filename. Without that segment there is no owner. An unknown folder still supplies its name, with an undefined source path.

## guard-module-inputs

- Refuse the test root itself, anything beneath it and any file with a complete binding, regardless of extension. Otherwise return `undefined`.
- Use the project's display path, with a trailing slash for directories. Distinguish the project test folder, a module's test folder, a file without an owner and a file with an owner.
- Prefer the bound module to the folder name and the bound functional spec id to the extensionless filename. The throwing guard raises an ordinary `Error` with the same refusal text only on refusal.

## inventory-project-files

- Use the language's test discovery once per distinct default or effective module test root, including imports. Include each test file once, sorted by absolute path.
- Select the root as for path ownership, but accept a string `module` without `func_id` for this choice. Report the folder's module only if known.
- Report only the first applicable problem: missing module folder, unknown folder, declared module different from the folder, or wrong configured root.
- Suggested destinations use the module's configured root or, failing that, the current root. Show project-relative paths with forward slashes and a trailing slash.
- Stamp configurations, modules, imports and test paths in that order. For a supplied list, preserve order and repetitions. Join `path:mtimeMs:size` entries with LF and no final LF, using `path:gone` for any stat error.

## switch-conformance

- A file's effective switch must be strictly `true`. For the project, check project settings first, then module configurations until one enables testing. An exception in either query yields `false`.
- Render `chat/conformance-switch` with both booleans `on` and `agentTesting` (second defaults to false), even when off. The bundled template contract in the prompts annex applies.
- When enabling for a target, use its own or inherited configuration only if the existing file defines the switch. In that case adopt legacy files, reselect the filename and edit its UTF-8 text with the settings editor. Return the written filename.
- Otherwise use the project settings writer and return `config.turri.yaml`.

## classify-testing-scripts

- Match basenames case-insensitively: unit `^run_unit_?tests[^/]*\.sh$`, conformance `^run_conformance_?tests[^/]*\.sh$`, preparation `^prepare_environment[^/]*\.sh$`. Preparation counts as a script but has no test kind.
- For `unit` and `conformance`, the skill is `implement-<kind>-testing-script` and the label is `<kind> testing script`. Reverse lookup requires an exact skill name and returns `undefined` for an unknown name.
- A static-check-only failure requires exit code 80 and a timeout flag other than `true`.
- For a resolved build path whose last `plain_modules` segment has a positive index, use the joined segments before it as the project root. Otherwise use the resolved source directory.

## discover-testing-scripts

- Ignore the build argument and the conformance switch. Use the pinned configuration module first, otherwise the supplied source's configuration owner. Lookup failure means no owner. Include the run mode only when defined.
- Without an owner, exclude from automatic discovery all three script paths claimed by each module's merged configuration. Trim paths and resolve them relative to the project root.
- Resolve explicit settings the same way. Accept any existing file regardless of name unless its path contains a `plain_modules` segment. Record a note for a rejected or missing path. For `missingPath` without an owner, substitute the active project filename alone for the first placeholder. Keep `alternativeSettings` for advice on ambiguous choices, not attribution.
- A preparation path rejected for being inside `plain_modules` prevents automatic preparation discovery. A missing preparation path or a rejected or missing test script still permits fallback.
- Search direct files by name in the project root, then `test_scripts/`, excluding claimed paths. For each kind use the first directory with exactly one candidate. With multiple candidates, record their sorted names only if there is no earlier note, then continue searching.
- Keep notes even after successful fallback. For each missing unit or conformance script with no owner but other module configurations, append those configurations, their named choices and the override instructions. Omit empty notes.

## require-testing-scripts

- The explicit `requireTestScripts` guard takes paths, not module policy. Check the unit path first and the conformance path only when requested. Only `undefined` means missing; do not check the filesystem or the off marker.
- Raise `MissingTestScriptError` with `moduleName` and `kind`, including that kind's discovery note when defined.
- The conformance-disabled copy retains the unit path, notes and run mode, omits preparation and conformance paths and sets `conformanceOff` to `true`.

## plan-scenarios

- List absent or empty test requirements first, then a missing conformance script only if agent testing is off. Use the pinned configuration or the source's configuration owner. Derive the project root from the build path when supplied, otherwise from the source project.
- For missing requirements, search imports depth first in declaration order. Strip one leading `./`; look beside each source before the original template directories. Skip unreadable, missing and repeated files.
- The first `stdlib/<kind>/<stack>` with kind other than `lang` and stack other than `common` determines the stack. Recommend `stdlib/<kind>/conformance/<stack>` only if its packaged `.plain` file exists. Otherwise recommend the module's own test requirements.
- Always end with the scenarios step, regardless of the switch or existing tests. Show `<test-directory>/<module>/<func-id>.plain` with the test directory relative to the project, using `.` for the root. Prefix the three-step explanation only for plans with multiple steps in script mode.

## diagnose-testing-gaps

- Return `undefined` when testing is off, no functional spec has scenarios or all applicable prerequisites are present. In agent mode treat the script step as inapplicable regardless of discovery, omitting it from steps, notes and instructions.
- Include specs with either scenario kind, inherited before local. Label each `<module>:<id>` using the item's module or the target as fallback. Show the first three labels and the count remaining, if any.
- Missing test requirements take precedence. Include the script step after them only when the script is also missing. When only the script is missing, append its discovery note if defined.

## check-plain-source

- Preserve the caller's filename. On the resolved path check the `.plain` extension, existence and test-path refusal in that order.
- Parse by basename with resolved template directories and the configured test root. Allow zero functional specs and missing test plain files.
- Across all allowed section items and both scenario kinds, group each `linked_resources` object's `target` by its `text` (an absent list contributes nothing). These are not `resources` tuples. Report every text naming multiple distinct targets, sorting the texts and each target list.
- On success keep own specs in parser order. For each, keep bindings matching both module and id in entry order. Display file paths relative to the project determined from the first template directory.
- Preserve a thrown error's name and message. For other thrown values use `Error` and the value's string form. Suggest conversion only for the language's outdated functionality hint or a diagnostic containing `is not allowed in a module file; test scenarios live in test plain files`. Join conversionStart (substituting the basename including extension, never directory components) and conversionEnd as the separate next step. Keep the original file field and parser message unchanged.

## check-plain-targets

- For a refused directory return only the refusal with the original target. Otherwise use absolute paths. In directories check sorted direct names ending in `.plain` without filtering by file type. An empty directory yields no results.
- Share a parse cache across file checks. Afterward check each represented project once in encounter order. Append only placement failures, one per affected project.
- Use misplacedCount as `errorType` with the total and suffix (empty for one, `s` otherwise), no `error` message, and `problems` of the form `<file> - <problem>`. List misplaced files in discovery order. Show distinct offending root names with a trailing slash each, separated by comma and space.

## format-plain-checks

- Use the basename unless the supplied name ends in `/`. Separate status, name and detail with two spaces. Join lines with LF and no final terminator.
- `PASS` shows the functional spec count or `no functional specs yet`, followed by any bases separated by comma and space.
- Indent spec rows eight spaces. Pad the id and the comma-space joined filenames to their respective maximum widths within the module, with two spaces between columns. Use `no test plain file` for missing files.
- Show only positive scenario counts, conformance before acceptance, or `no scenarios - not tested` if neither is positive. Put `WARN` lines after the rows.
- `FAIL` defaults to type `Error` only when the type is absent. For placement use e.g. `FAIL  tests/  3 test plain files outside a module's folder`, then the problem rows without a blank or repeated count. Indent each message line, problem and optional next step eight spaces. Omit only an initial empty message line.

## check-project-modules

- Keep failed language checks unchanged. Treat configuration owner lookup failure as a failed check. For batches use the language's target handling.
- Order warnings by testing, missing seed folder, then project build destination problem. Check the seed folder only for non-imports without bases. Omit warnings when empty.
- When testing is off, prefix the language's tested ids with the module name and a colon. When on, use the module's own gap only if there are no reachable dependent tips.
- Derive dependents from readable module and import frontmatter. Normalize base names by removing a leading `./`, directory components and `.plain`. Visit each module once and sort distinct terminal names excluding the subject.
- Parse each tip with its own test directory and the supplied template directories, allowing empty modules and optional test files. Ignore parse failures. Prefix each gap with the base and tip context. Cache dependent relationships and tip gaps within the parse scope.

## graph-module-links

- Resolve template directories as for `project.plain` in the absolute project root. Start with sorted direct `.plain` names in the root, then sorted direct names in `template/`. Ignore listing failures.
- Visit files in insertion order, retaining the first module name for each file. Record imports by language lookup, including stdlib, then bases by build-chain lookup. Keep unresolved paths as `null` and resolved reverse links in encounter order.
- Metadata validation errors take precedence. Recover declarations from CRLF-normalized raw frontmatter when possible, otherwise assume none. Contain secondary failures per file, including on the local-only inspection path. Preserve the primary diagnostic and all other files.
- Without a metadata error, report shared parser errors for imported files, stdlib files and files directly in `template/`. Elsewhere use ordinary parsing with empty modules allowed. Recover items independently of diagnostics in one parse cache scope.

## graph-source-items

- Language defaults start with `null` definition and module. Index each visible definition by concept and absolute `file:line`. Use its own path or language module lookup, skipping missing files. Keep the definition text without declared names. The first visible definition wins resolution.
- Include only local items, in this order: definitions, implementation requirements, test requirements, functional specs. Exclude imported list nodes. Use trimmed rendered list Markdown or the rendered functional body tokens. Identify each item by absolute file and one-based starting line.
- Only definitions declare names. The two lists from `extractConceptsFromDefinition` are declarations and syntax errors, not declarations and uses. Mentions come from the text itself. List mentioned concepts once in text order, excluding names the item declares. Default and unknown concepts resolve to `null`. Append item ids to the matching concepts' use lists.
- Preserve resource links in node order, with the language's resolved resource path or `null`.
- After Liquid expansion, match the trimmed first rendered line without a leading list marker (`^[-*+]\s+`), or `# <id>` for specs and scenarios. Keep the parsed line if it contains that text or the text is empty. Otherwise use the first source line containing the text, falling back to the parsed line.
- Shift each parsed link line by the change in its item's starting line. If the shifted line lacks `](target)`, search for that literal from the corrected item start.

## graph-scenario-bindings

- Each functional item starts with a `null` test file and empty scenario lists. Use test discovery order, deduplicating by absolute path across all roots before placement. Judge placement by the bound module's effective test root, not the first scan root. Failed discovery yields no test files.
- Parse files independently with project template directories and empty options. On parse failure retain the absolute path, error, `null` binding and empty lists.
- For parsed files retain the binding and scenario text with corrected source lines even if placement fails. A placement error takes precedence over a missing functional spec.
- For a well-placed but unmatched binding use `unboundFile` from the catalogue and `item: null`. Link valid files to the first functional item matching both module and id. Each successful binding replaces that item's file and both scenario lists rather than merging them.
