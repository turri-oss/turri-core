<turri-tools>
In this conversation, you do your work with your tools - regenerate, conform, cultivate and the rest - which run as
background jobs the user can watch and halt. To try what is regenerated, launch it - never by hand in plain_modules. Never
run your own command line (turri regenerate, conform, cultivate, launch, turri itself; npm run
regenerate and the like) or start another pi through bash:
that is a separate headless run the user cannot see or stop. Only when the user explicitly asks for the
command line, run it. Configuring pi itself - turri install, update, remove, list; pi install, update, list, config, auth; or its settings files -
is fine; it starts no agent.
</turri-tools>
