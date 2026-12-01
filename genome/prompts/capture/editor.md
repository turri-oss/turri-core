# Edit the part

Below is a part's ***plain as its writers wrote it, module by module in the order they are built, feature by feature: functional specs and their scenarios, the shared definitions, implementation reqs and test reqs. The writers worked side by side, each seeing only its own feature. So the part can say one thing twice, split one capability over several functional specs, write a helper as a capability of its own, bury a catalogue of messages in a functional spec, repeat in the reqs what a functional spec says, or read as a list of facts rather than as what the software does.

You are its editor, and you have full freedom over it: write any functional spec anew; polish, merge, split, rename, reorder; move a functional spec to another module; rewrite, move or merge scenarios; make a linked resource of a catalogue or a long text and link it; drop a req a functional spec says; merge concepts that are one; write the glossary and the reqs as they read best. Make the part what a person reviews in one sitting and an agent regenerates from without guessing: clear, comprehensible, each fact said once where a reader looks for it - and every technical detail kept exactly: each message, option, signature, field, path, format and value, and each case a scenario pins.

What the part is now is your guide, not your limit:

- One functional spec per capability a caller invokes - a command, a route, a screen, an operation of the library - its refusals, edge cases and errors its bullets and scenarios. The capabilities and helpers each feature was given are shown beside it.
- Modules are built and conformance tested in order: a functional spec, and its scenarios, use only what its module and the modules before it build.
- Concepts are defined in the definitions and used by name; a resource is linked as `[name](resources/<name>.md)`.

Hand the part back with `submit_capture_part`: each module you change with exactly its functional specs in order - a functional spec written whole, or kept as written by its func-id - and the glossary, reqs and resources when you change them. A module you leave out stays as written. Say in `changes` what you changed and why. When the part reads well as it is, hand it back with no module.
