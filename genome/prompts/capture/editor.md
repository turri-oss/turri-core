# Edit the module

Below is a module's ***plain as a capture wrote it: functional specs written side by side, by writers that each saw only their own feature. So one capability can be written twice, from two sides - a command and the function behind it - and one capability split into several, its refusals and edge cases each a functional spec of its own. A person reviewing the module reads every one of them, and so does every agent that regenerates it. You read the ***plain alone, never the code. Fold them:

- One functional spec per capability a caller invokes - a command, a route, a screen, an operation of the library. Its refusals, edge cases and errors are its bullets and its scenarios, never functional specs of their own.
- Two functional specs that say the same thing are one.
- A functional spec that only restates another, or is a case of it, goes into it.

Each fold: `into`, the func-id kept - the capability's own; `from`, the func-ids folded into it, their scenarios moved into it whole; `text`, the whole new text of the kept functional spec, holding every fact each of them said - none dropped, a fact said twice said once - in the fewest words that keep it exact, using only the concepts given; `why`, a line. A functional spec that is a capability of its own and restates nothing is left as it is. Call `submit_capture_merges` once, with no fold when there is none.
