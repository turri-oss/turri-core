## :Plain:
- The declaration bundle is a sequence of independent files, split at each `// src/plain/…ts` heading. Keep the index export subset distinct from direct file exports. Errors carry their class name. The language data lists literal source spellings, including escapes, interpolation slots and message fragments; catalogue examples use a stand-in directory, not fixed contents.

## read-directives
- Convert CRLF and CR to LF. At start only, lines of at least three dashes with optional trailing horizontal space enclose js-yaml; empty or non-mapping means {}. Return trimmed body. Before parsing restore as many leading newlines as the stripped prefix contained. Check old/new pairs before obsolete keys alone (`requires` → `base`, `import` → `imports`). Normalise imports, base, exported_concepts, required_concepts in that order; empty arrays pass. Concept list entries become `- <value>`; expand mapping entries to `- <key>: <value>` including literal null. Error values use Python-style None, True, False and quoted strings.

## find-files
- Absolute entry names reduce to basename; relative module paths keep folders with slash separators. Search absolute entry directory, existing sibling template subdirectory, resolved extras, then nonempty PLAIN_TEMPLATE_DIRS entries split on OS delimiter; deduplicate first wins. Strip one leading ./ before testing stdlib/. Compare possible shadows by real path. Blob threshold 8192 contiguous base64 alphabet characters including URL-safe variants; count optional data prefix and padding in reported match length.

## expand-source
- LiquidJS synchronous strict discovery on whole source, second render on line-restored content from loaded templates. Quoted include name and quoted string arguments only, isolated scope. Strip trailing whitespace and indent subsequent lines by include-site whitespace. Comment includes emit `{% include 'name' %}` without loading. Both custom filters require nonempty include scope; prohibited_chars fails at first prohibited character in supplied order. For code_variable use fresh 16-byte lowercase hex markers, restored as `{{ name }}` plus per-item name/value in registration order. Syntax positions use zero-based column.

## render-markdown
- mdast-util-from-markdown with micromark and mdast GFM table extensions. Retain raw text, HTML and code spans, emphasis delimiters, setext underline, thematic break, fence indent/delimiter/info, list leader, indentation and continuation width. Indented code uses four spaces. Render links as a backticked `[resource]` followed inside the same span by rendered label. Images use rendered children and URL. Trim outer newlines of joined blocks. Count blank lines from positions less removed comments; trailing list gap capped at one. Table cells take first line, escape pipes once, pad to column max (minimum 3), odd centre extra on right. Separator colons on both ends for centre, right end for right, neither otherwise.

## read-sections
- A marker is a paragraph containing only emphasis around strong text. Leading list sections use definitions, implementation reqs, test reqs; functional specs use ATX level 1. Id grammar `[a-z0-9]+(?:-[a-z0-9]+)*`. Keep source lines one-based. Module test headings checked on expanded text before Markdown.

## order-definitions
- Register introduced names then dependencies in first encounter order; edges from each distinct dependency to each introduced name. Ignore built-ins and co-defined names. Emit ready generations in insertion then release order. Stable sort by last assigned rank of each definition, fallback 0. Report elementary cycles in reference direction, prioritising definition order, with each definition once per cycle; show 10 and signal truncation only if more exist.

## parse-module
- Omit absent sections. Each list item carries trimmed Markdown and only populated optional annotations. Each functional spec has its id, rendered body, resources and both scenario arrays even if empty. Aggregate concept errors after expansion in implementation, test, functional, definition order following declaration errors. The option permitting no functionality does not bypass the implementation requirement check.

## reuse-parses
- Bound Markdown cache 1000 texts, independent file parses 500, cross-call module results 200 (oldest out). Validate the fingerprint AND the entire transitive read set on every independent hit (including errors). Propagate the dependencies of cached children as well as fresh reads. Record resolved entry text even outside search roots, imports, ancestors, nested Liquid inputs of any extension, test folder membership and binding text. Compare exact contents for content reads; for every search probe including misses check absent/directory/regular file and resolution in search order. Include link probes before the winner. A matching size and mtime is not proof of unchanged content. Full fingerprint: SHA-1 of newline-joined sorted file details per directory (cwd then template roots, immediate files only: absolute path, size, mtime in ms and for .plain also UTF-8 contents, colon-separated; missing dir uses dir:-), preceded by recursively sorted test .plain paths and text when applicable. Track consulted link stamps separately, including misses. Bypass reuse if fingerprint unavailable.

## select-context
- Digest UTF-8 text as lowercase SHA-256 hex; for structured sections first serialise JSON with four-space indentation. Use null for no variables. Substitute exact spaced placeholders only.

## highlight-source
- Load src/plain/plain.tmLanguage.json once beside the module, compile JS dg patterns, follow local repository includes without recursion. Earliest match wins, block end first on ties then grammar order. Emit nonoverlapping nonempty captures by position, coalesce adjacent equal scopes, advance past zero-width matches. Innermost exact or dot-prefix match: comment, keyword, entity.name.function → section, entity.name.tag.id → id, entity.name.type or entity.name.module → module, entity.punctuation or punctuation → bullet, variable → concept, string.quoted.other.plain → link, other string → literal.

## locate-changes
- Zero-based diff offsets, one-based source lines. Trim line ends, normalise links in sources and removals to rendered spans. Match additions/context once per location, previous file first starting after last hit and wrapping, other files in input order. Blank only immediately after previous hit. Skip git, hunk and backslash metadata. Match +++ paths by equality or slash suffix either way to files with initial frontmatter and func_id line. Restrict until another file header. Outside that restriction a nonblank nonsection removal maps to first surviving match without consuming it.

## list-stacks
- Walk stdlib recursively, skip unreadable folders. Trim text, extract description line, use empty imports on metadata failure. Slash names without suffix sorted by locale. Exclude /common, /conformance/ and stdlib/lang/ from stacks. Pair by inserting conformance/ before final component. Use example group order, maximum stack name width for text and supplied directory for paths. Empty Markdown is the empty string.
