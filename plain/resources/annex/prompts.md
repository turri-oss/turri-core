## inspect-prompts

- Resolve the bundled folder against the module URL using the catalogue's compiled path for a `.js` pathname and source path otherwise. Its native filesystem path includes the trailing separator. Treat a supplied path as a directory and a supplied file URL as-is.
- Snapshot recursively only lowercase `.md` entries with valid slash-separated template names. Read UTF-8 with CRLF normalised to LF; parse on demand and retain successful parses. Quote invalid names as JSON.
- :BundledPromptFailure: uses the catalogue's error name and diagnostic. Substitute the native bundled folder and the original Error's message, or the string conversion of any non-Error cause. Preserve the cause itself by identity.
- Use the prompt catalogue's name and value patterns and diagnostic wording. Unescaped triple opening braces take precedence over other syntax errors. Line numbers start at 1 and refer to the start of the tag or literal in error.
- Include the entire inclusion chain in cycle errors. Value kinds must agree across partials and both branches, even when a branch is not selected.

## format-prompts

- The distributed `dist/genome/prompts` snapshot belongs to the compiled build. Never fall back to a checkout's templates.
- The bundled `chat/conformance-switch.md` requires both `on` and `agentTesting` as flags. Keep the existing outer `on` branches; the prerequisite passage at the end of the enabled branch is exactly the following, including the inner closing tag before the outer alternative:

```handlebars
{{#if agentTesting}}Write test reqs before scenarios. Agents run the suites without testing scripts.
{{else}}Scenarios are tested only once their module has test reqs and the project a conformance testing script: when you
write scenarios and one of those is missing, write it first, in that order - the test reqs, then the script with
implement-conformance-testing-script - asking nothing: conformance tests on is the person's yes to them.
{{/if}}
```

- The catalogue's tag pattern applies throughout the template. `\{{` emits literal `{{`. Trim tag bodies. Insert text values verbatim, without escaping or interpreting their contents as tags.
- Accept `{{name}}`, `{{> name}}`, comments beginning `!--` and nested `{{#if name}}` blocks with at most one `{{else}}` and a matching `{{/if}}`. Reject unmatched opening braces, unsupported tags and unbalanced blocks.
- A control, comment or partial alone on a line consumes the surrounding whitespace and line ending. For a nonempty standalone partial, retain the indentation on every output line and the original line's LF if present. An empty partial leaves no blank line.
- Remove one trailing LF from each partial expansion and from the final result. Report required-value errors in first-use order before reporting extra supplied keys.

## supply-rules

- Only direct entries ending in lowercase `.md` qualify, in lexicographic filename order. For exclusions, ignore a final `.md` and treat leading `concise-specs` before a hyphen or the end as `concise-memento`.
- Sort by UTF-16 code units. Join the nonempty parts of the `stdlib` rule and live catalogue with two LFs.
- In `rules/plain-rules`, the `rules` value contains each body between `<rule name="NAME">` and `</rule>` on separate lines, with two LFs between rules. Estimate thousands of tokens by rounding the total UTF-16 length of the bodies divided by 4,000.

## describe-toolchains

- Use system language readiness for the `agent/toolchains` template. `anyReady` and `anyMissing` indicate whether the corresponding `ready` and `missing` lists are nonempty.
- Each entry names the language followed by its commands in parentheses. Separate commands and entries with a comma and a space.
