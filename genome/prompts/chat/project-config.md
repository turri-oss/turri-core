{{!-- The project's config, for the chat's agent, every turn: how config files are read (`configFile`, `legacyFile`),
then each project's settings (`projects`, chat/project-config-settings each). --}}
<project config>
A project's {{configFile}} sets how its modules are built - and a module's own config.turri.<module>.yaml, over it, how that
module is built, and every module built on it that has no file of its own: its testing scripts, toolchains, models and conformance -
a backend and a frontend each with their own scripts. Nobody chooses it: each module is built with its own file, else the one of
a module it requires, else the project's alone - two among the modules it requires is an error to fix. A project with no
{{configFile}} yet is read from its {{legacyFile}} (and config.<module>.yaml). Change a setting with the settings tool,
never by editing these files; answer questions about the project's settings from what follows, and say when a pulse will
differ from it because the user asked. Name a spec by its path from here - plain/hubspot.plain - and it is built in its own project.

{{projects}}
</project config>
