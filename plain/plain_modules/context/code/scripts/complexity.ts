import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { Linter, type Rule } from "eslint";
import sonar from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

const limits = { lines: 100, cyclomatic: 20, cognitive: 15, depth: 4, params: 5 };
type Metric = keyof typeof limits;
const metrics = Object.keys(limits) as Metric[];
type Scores = Record<Metric, number>;
type Row = { key: string; line: number; scores: Scores };
type Baseline = Record<string, Partial<Scores>>;
const baselineFile = "complexity-baseline.json";

// Keep the enclosing names, not line numbers. Repeated callbacks in the same scope are numbered in source order.
function nameOf(node: Rule.Node, source: Rule.RuleContext["sourceCode"]): string {
  if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression") && node.id) return node.id.name;
  const parent = node.parent;
  switch (parent?.type) {
    case "VariableDeclarator":
      return parent.id.type === "Identifier" ? parent.id.name : "binding";
    case "Property": {
      const owner = parent.parent;
      const key = source.getText(parent.key);
      if (owner.type !== "ObjectExpression") return key;
      const named = owner.properties.find((prop) => prop.type === "Property" && prop.key.type === "Identifier" && prop.key.name === "name");
      const label = named?.type === "Property" ? named.value : owner.parent.type === "CallExpression" ? owner.parent.arguments[0] : undefined;
      if (label?.type === "Literal" && typeof label.value === "string") return `${label.value}.${key}`;
      if (owner.parent.type === "VariableDeclarator" && owner.parent.id.type === "Identifier") return `${owner.parent.id.name}.${key}`;
      return key;
    }
    case "PropertyDefinition":
    case "MethodDefinition": {
      const cls = parent.parent.parent;
      const name = cls?.type === "ClassDeclaration" || cls?.type === "ClassExpression" ? cls.id?.name : undefined;
      return `${name ?? "class"}.${parent.static ? "static." : ""}${source.getText(parent.key)}`;
    }
    case "AssignmentExpression":
      return source.getText(parent.left);
    case "CallExpression": {
      const first = parent.arguments[0];
      const label = first?.type === "Literal" && typeof first.value === "string" ? first.value : "";
      return `${source.getLastToken(parent.callee)?.value}(${label})`;
    }
    default:
      return "callback";
  }
}

// ESLint reports methods at the property key and arrows at the arrow token. Associate each diagnostic with
// the innermost function containing that position, including nested functions on the same line.
export function measure(file: string, text: string): Row[] {
  const functions: Array<Row & { start: number; end: number }> = [];
  const occurrences = new Map<string, number>();
  const collect: Rule.RuleModule = {
    create(context) {
      return {
        ":function"(node: Rule.Node) {
          if (node.type !== "FunctionDeclaration" && node.type !== "FunctionExpression" && node.type !== "ArrowFunctionExpression") return;
          const parent = node.parent;
          const head = parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition" ? parent : node;
          const start = head.range![0];
          const outer = functions.findLast((fn) => fn.end > start);
          const name = `${outer?.key ?? file}::${nameOf(node, context.sourceCode)}`;
          const count = (occurrences.get(name) ?? 0) + 1;
          occurrences.set(name, count);
          functions.push({
            key: count === 1 ? name : `${name}#${count}`,
            line: head.loc!.start.line,
            start,
            end: node.range![1],
            scores: { lines: 0, cyclomatic: 0, cognitive: 0, depth: 0, params: node.params.length },
          });
        },
      };
    },
  };
  const linter = new Linter();
  const messages = linter.verify(
    text,
    {
      files: ["**/*.ts"],
      languageOptions: { parser: tseslint.parser },
      plugins: { sonar, local: { rules: { collect } } },
      rules: {
        "local/collect": "error",
        "max-lines-per-function": ["error", { max: 0, skipBlankLines: true, skipComments: true, IIFEs: true }],
        complexity: ["error", 0],
        "sonar/cognitive-complexity": ["error", 0],
        "max-depth": ["error", 0],
      },
    },
    { filename: file, allowInlineConfig: false },
  );

  const source = linter.getSourceCode();
  for (const message of messages) {
    const fail = () => new Error(`${file}:${message.line} cannot measure ${message.ruleId ?? "source"}: ${message.message}`);
    if (!message.ruleId) throw fail();
    const pos = source.getIndexFromLoc({ line: message.line, column: message.column - 1 });
    const fn = functions.findLast(({ start, end }) => start <= pos && pos < end);
    if (!fn) continue; // e.g. a class static block or top-level loop
    const { scores } = fn;
    // Linter.verify exposes formatted messages rather than the rules' numeric data. Fail on unfamiliar formats.
    const read = (pattern: RegExp) => {
      const value = pattern.exec(message.message)?.[1];
      if (!value) throw fail();
      return Number(value);
    };
    switch (message.ruleId) {
      case "max-lines-per-function":
        scores.lines = read(/too many lines \((\d+)\)/);
        break;
      case "complexity":
        scores.cyclomatic = read(/complexity of (\d+)/);
        break;
      case "sonar/cognitive-complexity":
        scores.cognitive = read(/Complexity from (\d+)/);
        break;
      case "max-depth":
        scores.depth = Math.max(scores.depth, read(/too deeply \((\d+)\)/));
        break;
      default:
        throw fail();
    }
  }
  for (const fn of functions) {
    if (!fn.scores.lines || !fn.scores.cyclomatic) throw new Error(`Incomplete measurement for ${fn.key} at line ${fn.line}`);
  }
  return functions;
}

export function compare(rows: Row[], baseline: Baseline) {
  const current: Baseline = {};
  const regressions: string[] = [];
  for (const { key, line, scores } of rows) {
    for (const metric of metrics) {
      const value = scores[metric];
      if (value <= limits[metric]) continue;
      (current[key] ??= {})[metric] = value;
      const allowed = baseline[key]?.[metric] ?? limits[metric];
      if (value > allowed) regressions.push(`${key} (line ${line}): ${metric} ${value} exceeds ${allowed}`);
    }
  }
  const stale = Object.keys(baseline).filter((key) =>
    metrics.some((metric) => baseline[key]?.[metric] !== undefined && baseline[key]?.[metric] !== current[key]?.[metric]),
  );
  return { current, regressions, stale };
}

function formatBaseline(baseline: Baseline) {
  const entries = Object.entries(baseline).map(([key, scores]) => `  ${JSON.stringify(key)}: ${JSON.stringify(scores)}`);
  return `{\n${entries.join(",\n")}\n}\n`;
}

function main(mode: string | undefined) {
  if (mode && mode !== "--check" && mode !== "--update") throw new Error("Expected --check or --update");
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => file.split(sep).join("/"))
    .sort();
  const rows = files.flatMap((file) => measure(`src/${file}`, readFileSync(join("src", file), "utf8")));
  if (!rows.length) throw new Error("No production functions measured");
  const baseline: Baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  const { current, regressions, stale } = compare(rows, baseline);
  const over = rows.filter((row) => current[row.key]);
  console.log(`${files.length} files, ${rows.length} functions, ${over.length} over at least one limit.`);
  if (!mode) {
    console.log(metrics.map((m) => `${m} > ${limits[m]}: ${over.filter((r) => r.scores[m] > limits[m]).length}`).join(" | "));
    console.log("\nLines  Cyclomatic  Cognitive  Depth  Params  File:line and function");
    for (const row of over.sort((a, b) => b.scores.cognitive - a.scores.cognitive || b.scores.cyclomatic - a.scores.cyclomatic)) {
      const widths = [5, 10, 9, 5, 6];
      console.log(metrics.map((m, i) => String(row.scores[m]).padStart(widths[i]!)).join("  "), row.key.replace("::", `:${row.line}  `));
    }
    return;
  }
  if (regressions.length) {
    console.error(regressions.join("\n"));
    process.exitCode = 1;
  } else if (mode === "--update") {
    writeFileSync(baselineFile, formatBaseline(current));
    console.log(`Updated ${baselineFile}.`);
  } else if (stale.length) {
    console.error(`${stale.length} allowances can be tightened or removed. Run npm run complexity:update and include the baseline change.`);
    process.exitCode = 1;
  } else console.log("No complexity regressions.");
}

if (import.meta.main) main(process.argv[2]);
