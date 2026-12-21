# Take out the code of these functional specs

`{{folder}}` is the person's application, and turri builds part of it from a ***plain module. That part is to be built
again from scratch: the next agent writes the code of every functional spec below anew. Before it does, you take
their code out - and nothing else.

The functional specs to take out, by `module:func-id`:

{{specs}}

Where their code is - turri's code map, file by file: each functional spec that holds code in the file, and what its
pulses added there. Only these files hold their code.

{{map}}

What to do:

- Remove what the map says each pulse added: the functions, components, routes, handlers, styles and tests that are
  the functional specs' own. A file that holds nothing else is deleted; in a file that holds other code too, only
  their part goes, and what is left still reads as code - an import of what you removed taken out with it, and
  their `module:func-id` marks with it: in its comments, and in the comment that opens the file, which says what
  the file holds and which functional specs are in it.
- Leave everything else as it is: code no functional spec describes, the person's own changes, the files the map does
  not name. When you cannot tell whether a piece is theirs, leave it: the next agent builds over what is left.
- Nothing is run: no tests, no build. Edit and delete, and stop. You have little time - about 30 seconds - so take the
  biggest parts out first, in as few calls as you can, several in one turn.

When you are done, say in a sentence or two what you took out.
