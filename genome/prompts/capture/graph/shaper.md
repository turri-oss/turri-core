# Shape the graph

The capture's graph is below: cards of the code's chunks gave its behaviours, and code formed the features from the interface along the edges - one from each entry, a behaviour owned by the narrowest feature that reaches it. Next the features are gathered into modules, in the order they are built, and then each feature goes to a writer of its own, all side by side, each seeing only its feature. So what the graph says now is what the ***plain says: a capability split over two features is written twice, by two writers who never see each other; a helper made a feature is written as a capability no caller invokes; two cards' words for one behaviour are captured twice.

Code cannot tell those apart. You can. Shape the graph as you judge right - you have full freedom over it:

- **One feature per capability a caller invokes**: a command a user runs, a route a client calls, a screen, an operation another package of the software - or a client of the library - calls. A capability seen from two sides - a command and the function behind it, an operation and its re-export - is one feature: merge them.
- **A helper is part of the capability it serves**: a validator or a parser of a command's arguments, a constant holding its text, the entry point that dispatches to it - move its behaviours, or merge its feature, into that capability's, even where the original's own unit tests call it.
- **A feature too broad is split**, along the capabilities it holds; a feature that is no capability and serves none is dropped, its behaviours incidental.
- **A behaviour said twice is one**: two cards' words for the same fact merged into one, what pointed at either pointing at it. A behaviour nothing relies on - debug output, a leftover - is dropped.
- **An entry goes with the capability it is**: move it when code put it with another.
- **A concept is one**: two concepts of the glossary that are the same idea are merged into one, the kept one's definition saying it whole.
- **Named for what it is**: rename a feature whose name or line says what code saw rather than the capability.

Then name each feature's **capabilities**, as it ends up: the entries a caller invokes it by. Its writer writes one functional spec for each, and its other entries - helpers, an entry point that dispatches, a constant - as part of them, never specs of their own; coverage counts them covered once the feature is written.

Leave alone what is right - most of it may be. Nothing is lost: every behaviour ends owned by one feature, dropped with why, or a rule's case. Code applies your operations in the order you give them, and refuses one that would leave a behaviour with no owner, or two. Features and behaviours are named by their ids as listed; `read_feature` shows a feature whole, and the code is there to read where the graph leaves you unsure. Call `submit_capture_shape` once, with every operation and why - none when the graph is right.
