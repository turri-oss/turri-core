---
name: research
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.
---

Hand the research to a **sub-agent** where you have one (turri's `subagent` tool, given the folders to read, with a `result_file`), so you keep working while it reads; several research questions go to several sub-agents in one turn. Without one, or when the question needs the web and the sub-agent has no way to it, do the research yourself.

Its job:

1. Investigate the question against **primary sources** (official docs, source code, specs, first-party APIs), not a secondary write-up of them. Follow every claim back to the source that owns it.
2. Write the findings to a single Markdown file, citing each claim's source.
3. Save it where the repo already keeps such notes; match the existing convention, and if there is none, put it somewhere sensible and say where.
