## inspect-prompts

- The default template directory is `genome/prompts/` in the package, independent of the working directory. Treat a supplied path as a directory and a supplied file URL as-is.
- Read `<name>.md` as UTF-8 with CRLF normalised to LF. Each library retains the first successful load of each template. File errors propagate.
- Use the prompt catalogue's name and value patterns and diagnostic wording. Unescaped triple opening braces take precedence over other syntax errors. Line numbers start at 1 and refer to the start of the tag or literal in error.
- Include the entire inclusion chain in cycle errors. Value kinds must agree across partials and both branches, even when a branch is not selected.

## format-prompts

- The catalogue's tag pattern applies throughout the template. `\{{` emits literal `{{`. Trim tag bodies. Insert text values verbatim, without escaping or interpreting their contents as tags.
- Accept `{{name}}`, `{{> name}}`, comments beginning `!--` and nested `{{#if name}}` blocks with at most one `{{else}}` and a matching `{{/if}}`. Reject unmatched opening braces, unsupported tags and unbalanced blocks.
- A control, comment or partial alone on a line consumes the surrounding whitespace and line ending. For a nonempty standalone partial, retain the indentation on every output line and the original line's LF if present. An empty partial leaves no blank line.
- Remove one trailing LF from each partial expansion and from the final result. Report required-value errors in first-use order before reporting extra supplied keys.

## supply-rules

- Only direct entries ending in lowercase `.md` qualify, in lexicographic filename order. For exclusions, ignore a final `.md` and treat leading `concise-specs` before a hyphen or the end as `concise-memento`.
- Join the nonempty parts of the `stdlib` rule and live catalogue with two LFs. An individual rule file read error propagates.
- In `rules/plain-rules`, the `rules` value contains each body between `<rule name="NAME">` and `</rule>` on separate lines, with two LFs between rules. Estimate thousands of tokens by rounding the total UTF-16 length of the bodies divided by 4,000.

## describe-toolchains

- Use system language readiness for the `agent/toolchains` template. `anyReady` and `anyMissing` indicate whether the corresponding `ready` and `missing` lists are nonempty.
- Each entry names the language followed by its commands in parentheses. Separate commands and entries with a comma and a space.
