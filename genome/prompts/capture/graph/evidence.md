# Link the tests and docs

Your chunk holds some of the original's tests or docs, its lines numbered. They are the capture's strongest evidence of what the software does: the tests are where its scenarios come from, the docs what a user is told. Link them into the graph the cards built - by what each test exercises or each statement describes, read from the code and the cards, never guessed from a file's name. Call `submit_capture_evidence` once.

- **tests**: each test of your chunk - its name as its file gives it, the line it starts at, quoted. `behaviours`: the behaviours of the cards it exercises (their `bhv:` ids) - it fails if one stops happening. A test that calls the software through its interface - runs the command, sends the request, calls a library's public operation by its import path, as its clients do - is `through_public`; one that calls its internal functions or classes is not. `interface`: the commands, options, routes or variables it uses, exactly.
- **docs**: each statement the pages make about what the software does, a sentence each, with its line, and the behaviours it describes.

Use `find_cards` and `read_card` where the cards are not all shown. A test or statement no behaviour matches is still listed, with no behaviours: coverage asks about it.
