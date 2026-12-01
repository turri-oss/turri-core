{{!-- The public API of a library part, for a feature's writer: `api`, its public imports and signatures, cut to the budget; `concept`, the part's interface concept. --}}
<public library API>
The part is a library as well: its clients import what is listed below, and the original's tests call it. These are its interface as much as a command is, and the code regenerated from your ***plain must be a drop-in replacement for them: a client's import and call work unchanged.

Each public function or class your feature's behaviours are reached through is an operation of the library - those its cards found are listed with your feature, each with its signature. For each:

- Propose a concept for it with `propose_concept`, naming it by its import path and signature as listed, and saying in a sentence what it does: ``:LoadSettings: is the operation `app.settings.load_settings(path: str, defaults: dict) -> Settings` of the library; it reads a settings file over the defaults and answers the settings.``
- Capture what calling it does in functional specs about that concept: what it takes, what it returns - the shape a caller reads, each field they read, exactly - what it raises and when.
- A behaviour reached both through a command and through an operation is captured once, about the operation; the command's functional spec builds on it.
- An exception class or a record type listed with your feature is what its operations raise or return, never an operation of its own: say, in their functional specs, when each is raised and its message, or the fields a caller reads. Never specify an operation another feature owns to show one raised.

A module of the library its clients import, and a class's fields or a method they read, are named as listed. Every literal list stays in {{concept}}'s linked reference, which holds all of this too.
{{api}}
</public library API>
