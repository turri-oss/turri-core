import { describe, expect, it } from "vitest";
import { compare, measure } from "../../scripts/complexity.ts";

const scan = (text: string) => measure("src/example.ts", text);

describe("the complexity baseline", () => {
  it("attributes branches and nesting to the callback, not its enclosing function", () => {
    const [outer, inner] = scan(`function register() {
      // The handler runs later.

      pi.on("start", (value: number) => {
        if (value) {
          if (value > 2) return;
        }
      });
    }`);
    expect(outer?.scores).toMatchObject({ lines: 7, cyclomatic: 1, depth: 0 });
    expect(inner?.scores).toEqual({ lines: 5, cyclomatic: 3, cognitive: 3, depth: 2, params: 1 });
  });

  it("keeps a handler's allowance across line moves and unrelated registrations", () => {
    const handler = 'pi.on("start", (a,b,c,d,e,f) => a);';
    const { current } = compare(scan(handler), {});
    expect(compare(scan(`pi.on("end", () => {});\n${handler}`), current).regressions).toEqual([]);
    expect(compare(scan(handler.replace('"start"', '"end"')), current).regressions).toHaveLength(1);
  });

  it("checks each metric independently, tightens improvements and drops resolved or deleted exceptions", () => {
    const [row] = scan("function work(a,b,c,d,e,f) {}");
    if (!row) throw new Error("Expected a function");
    const baseline = { [row.key]: { params: 7, cognitive: 20 } };
    const improved = compare([row], baseline);
    expect(improved).toEqual({ current: { [row.key]: { params: 6 } }, stale: [row.key], regressions: [] });
    const worse = scan("function work(a,b,c,d,e,f,g) {}");
    expect(compare(worse, improved.current).regressions).toHaveLength(1);
    expect(compare(scan("function work(a,b,c,d,e) {}"), baseline).current).toEqual({});
    expect(compare([], baseline).stale).toEqual([row.key]);
    expect(compare(scan(`function work(){\n${"  use();\n".repeat(99)}}`), baseline).regressions).toEqual([expect.stringContaining("lines 101 exceeds 100")]);
  });
});
