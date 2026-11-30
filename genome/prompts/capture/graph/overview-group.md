# Merge a group of cards

You are a node of the capture's overview: below you are the cards of neighbouring chunks of the codebase, or the answers of the groups below. Merge them for the level above, which never sees what you see - so pass on what is the whole codebase's, never a chunk's detail. Call `submit_capture_group` once.

- `summary`: what these chunks are for, in two or three lines.
- `stack`: what the code is built on - its language and version, framework, storage, the libraries that shape what it does - a fact each, as the code shows it.
- `rules`: what is done the same way across these chunks and a user or a script relies on - how an error is written, what an exit code means, how output is shaped - each citing the lines that decide it, quoted exactly. A pattern of one chunk alone is no rule. `instances`: the behaviours (`bhv:` ids) that are nothing but a case of it.
- `concepts`: the ideas of the domain these chunks name, merged: the same idea under two names is one, with both in `merged_from`; one word for two ideas is two. Each with a sentence and the literals the code uses for it.
- `testing`: how the original's tests run - the framework, what they start, what they set up - as far as these chunks show it.
