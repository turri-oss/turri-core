{{!-- The library's public names a chunk defines, for its card's agent. `names`: a line each, the extractor's row and where it is. --}}
<what the library's clients import from your chunk>
The codebase is a library as well: its clients - the original's tests, its package's exports - import these from your chunk, so they are its interface as much as a command is. Each is an `export` in your card's interface: `name` the import path as listed, `signature` its parameters and result as the code declares them (a class's fields), and in `behaviours` what calling it does - what it returns, the shape a caller reads, and what it raises and when, each a behaviour with its line.
{{names}}
</what the library's clients import from your chunk>
