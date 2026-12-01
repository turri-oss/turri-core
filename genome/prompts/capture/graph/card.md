# Write the card of your chunk

Your chunk is a piece of the codebase, its lines numbered. Read it - and whatever else of the codebase a question leads you to - and write its card with `submit_capture_card`: the facts every later agent works from. Writers of ***plain start from cards, so what is not on one is found only by luck.

- **behaviours** - each thing the chunk does that can be observed: a sentence, with the line that does it. A command adding two numbers, an error printed when an argument is not a number, an exit code, a file written, an event emitted. One behaviour is one fact a test could check. `visible`: `user` when a user or client could notice it, `internal` when only the code does. Name them b1, b2, ...
- **links** - for each behaviour, what it acts on in this chunk: the symbols it `uses` (a function it calls, a constant or type it reads), the state it `reads` or `writes`, the event it `emits` or `listens` to, a name it `registers` or `invokes`, a file it `loads`. Each with the line that does it. These are the graph's edges inside your chunk: without them, nothing can follow what a behaviour sets off. Never leave a behaviour unlinked when it acts on something here.
- **symbols** - what the chunk defines, by its exact name, its file and lines; `key` for a type, record or variable that holds or carries state between chunks.
- **states** - what chunks share without calling each other: a config key, an environment variable, a file, an event, a name registered or invoked (a tool, a route, a command), a context. Its literal exactly, with the line where this chunk touches it.
- **needs** - what a behaviour reaches in *another* chunk of this codebase: a function defined elsewhere, a config key another chunk writes. Never a library's or the language's. Another agent's card holds the other end; you link it later.
- **interface** - what a user or client calls or sets here: each command, argument, option, route, environment variable, config key, event or public export, by its exact name, with its line and the behaviours using it makes happen. Where the codebase is a library, what its clients import is its interface too: each public function, class or constant they import is an `export`, by its import path, with its signature, and behaviours for what calling it does, returns and raises.
- **concepts** - the ideas of the domain the chunk works with, in the domain's words, a sentence each, with the literals the code uses for them.
- **patterns** - what the chunk does the way the rest of the code does too: how an error is written, what an exit code means, how output is shaped.

The `summary` is one line: what the chunk is for. Facts, not ***plain: no functional specs, no scenarios.
