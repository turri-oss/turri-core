# Sort the files

Each file of the codebase gets one fate, decided once, before anything is read:

- **capture** - the software's own source: chunked, read and captured into ***plain.
- **carry** - copied byte for byte into the captured project's base folder, never captured: content the software loads at run time (prompts, templates, a grammar, data files), its assets (images, fonts, media), vendored code.
- **evidence** - read by agents, never copied: the original's tests (unit and end-to-end, with their fixtures and harness) and its docs.
- **leave-out** - nothing the software is or loads: build and packaging tooling, generated files, CI, editor settings, lock files, licences, manifests.

A regex has labelled every file by its name, shown beside each as `kind -> fate`. It is often wrong: a folder of end-to-end tests not named `tests`, a script that is tooling and not the software, data the code loads labelled as other. You see the folders and the files' names alone - open nothing. Correct what the regex got wrong, by folder or glob, with why; leave what it got right. Call `submit_capture_kinds` once - an empty list when the regex is right everywhere.
