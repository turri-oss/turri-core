import { existsSync } from "node:fs";
import { join } from "node:path";

// Compare what a consumer receives, not comments on the implementation or the index re-exports.
export function checkSdkDocs(ts, program, build, library, bundle, errors) {
  const complete = existsSync(join(build, "src", library, "index.ts"));
  const sections = bundle.split(/^\/\/ (src\/[^\r\n]+\.ts)\r?$/m);
  let listed = 0,
    checked = 0;
  function declarations(nodes) {
    const result = new Map();
    for (const node of nodes) {
      if (ts.isVariableStatement(node)) {
        for (const variable of node.declarationList.declarations) result.set(variable.name.getText(), node);
      } else if (node.name) result.set(node.name.getText(), node);
    }
    return result;
  }
  function doc(node, searchFrom) {
    const block = node.jsDoc?.at(-1);
    if (block)
      return block
        .getText()
        .slice(3, -2)
        .replace(/\n[ \t]*\* ?/g, "\n")
        .replace(/\s+/g, " ")
        .trim();
    if (searchFrom !== undefined) {
      const sf = node.getSourceFile();
      const ranges = ts.getLeadingCommentRanges(sf.text, searchFrom) ?? [];
      const jsdoc = ranges
        .filter((r) => {
          const t = sf.text.slice(r.pos, r.end);
          return t.startsWith("/**") && !t.startsWith("/***");
        })
        .at(-1);
      if (jsdoc)
        return sf.text
          .slice(jsdoc.pos, jsdoc.end)
          .slice(3, -2)
          .replace(/\n[ \t]*\* ?/g, "\n")
          .replace(/\s+/g, " ")
          .trim();
    }
    return undefined;
  }
  function variantIdentity(node) {
    const sf = node.getSourceFile();
    if (ts.isTypeLiteralNode(node)) {
      const kindMember = node.members.find((m) => m.name && (m.name.getText(sf) === "kind" || m.name.getText(sf) === "type"));
      if (kindMember && kindMember.type && ts.isLiteralTypeNode(kindMember.type)) {
        return `${kindMember.name.getText(sf)}:${kindMember.type.getText(sf)}`;
      }
      const names = node.members
        .map((m) => m.name?.getText(sf) ?? "")
        .filter(Boolean)
        .sort();
      if (names.length) return `{${names.join(",")}}`;
    }
    if (ts.isTypeReferenceNode(node)) return node.typeName.getText(sf);
    if (ts.isLiteralTypeNode(node)) return node.getText(sf);
    return node.getText(sf).replace(/\s+/g, " ").trim();
  }
  function compareTypeNode(label, expected, actual) {
    if (!expected || !actual) return;
    if (ts.isParenthesizedTypeNode(expected)) expected = expected.type;
    if (ts.isParenthesizedTypeNode(actual)) actual = actual.type;
    if (ts.isTypeLiteralNode(expected) && ts.isTypeLiteralNode(actual)) {
      const members = declarations(actual.members ?? []);
      for (const [name, member] of declarations(expected.members)) compare(`${label}.${name}`, member, members.get(name));
    } else if ((ts.isUnionTypeNode(expected) && ts.isUnionTypeNode(actual)) || (ts.isIntersectionTypeNode(expected) && ts.isIntersectionTypeNode(actual))) {
      const actualById = new Map();
      for (let i = 0; i < actual.types.length; i++) {
        const v = actual.types[i];
        const id = variantIdentity(v);
        if (!actualById.has(id)) actualById.set(id, { node: v, searchFrom: i > 0 ? actual.types[i - 1].end : actual.pos });
      }
      for (let i = 0; i < expected.types.length; i++) {
        const ev = expected.types[i];
        const id = variantIdentity(ev);
        const eSearch = i > 0 ? expected.types[i - 1].end : expected.pos;
        const match = actualById.get(id);
        if (!match) {
          if (complete && doc(ev, eSearch) !== undefined) {
            errors.push(`${label} (${id}): SDK union variant missing from TypeScript output`);
          }
          continue;
        }
        compare(`${label} (${id})`, ev, match.node, eSearch, match.searchFrom);
      }
    } else if (ts.isArrayTypeNode(expected) && ts.isArrayTypeNode(actual)) {
      compareTypeNode(`${label}[]`, expected.elementType, actual.elementType);
    } else if (ts.isTypeReferenceNode(expected) && ts.isTypeReferenceNode(actual) && expected.typeArguments && actual.typeArguments) {
      for (let i = 0; i < Math.min(expected.typeArguments.length, actual.typeArguments.length); i++) {
        compareTypeNode(`${label}<${i}>`, expected.typeArguments[i], actual.typeArguments[i]);
      }
    }
  }
  function compare(label, expected, actual, expectedSearchFrom, actualSearchFrom) {
    if (!expected) return errors.push(`${label}: SDK declaration missing from ${library}.d.ts`);
    if (!actual) {
      if (complete) errors.push(`${label}: SDK declaration missing from TypeScript output`);
      return;
    }
    checked++;
    const want = doc(expected, expectedSearchFrom),
      got = doc(actual, actualSearchFrom);
    if (want !== got) {
      const problem = want === undefined ? "unexpected" : got === undefined ? "missing" : "changed";
      errors.push(`${label}: ${problem} emitted JSDoc. Match resources/interface/${library}.d.ts; use ordinary comments for file summaries.`);
    }
    if (expected.members) {
      const members = declarations(actual.members ?? []);
      for (const [name, member] of declarations(expected.members)) compare(`${label}.${name}`, member, members.get(name));
    }
    if (expected.type && actual.type) {
      compareTypeNode(label, expected.type, actual.type);
    }
  }
  for (let i = 1; i < sections.length; i += 2) {
    const file = sections[i],
      text = sections[i + 1];
    const sdk = /^\/\/ SDK: (.+)$/m.exec(text);
    if (!sdk) continue;
    const parse = (input) => ts.createSourceFile(`${file}.d.ts`, input, ts.ScriptTarget.Latest, true).statements;
    const reference = parse(text);
    const expected = declarations(reference.length && ts.isModuleDeclaration(reference[0]) ? reference[0].body.statements : reference);
    const names = sdk[1].trim() === "all exported declarations" ? [...expected.keys()] : sdk[1].split(",").map((name) => name.trim());
    listed += names.length;
    const source = program.getSourceFile(join(build, file));
    if (!source) {
      if (complete) errors.push(`${file}: missing SDK source`);
      continue;
    }
    let emitted;
    const result = program.emit(
      source,
      (path, content) => {
        if (path.endsWith(".d.ts")) emitted = declarations(parse(content));
      },
      undefined,
      true,
    );
    if (!emitted) {
      const reasons = result.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
      errors.push(`${file}: no declaration output. ${reasons.join(" ")}`);
      continue;
    }
    for (const name of names) compare(`${file}: ${name}`, expected.get(name), emitted.get(name));
  }
  if (!listed) errors.push(`resources/interface/${library}.d.ts: missing SDK: lists`);
  console.log(`SDK documentation: checked ${checked} declarations and members (${complete ? "complete" : "partial"} ${library})`);
}
