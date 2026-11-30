import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load as loadYaml } from "js-yaml";
import { captureDir } from "../state.ts";
import type { Graph } from "./graph.ts";

/**
 * What must come out, checked after each step that could break it (docs/capture.md, "Debugging it"):
 * `.turri/capture/expect.yaml` lists behaviours, edges, rules and features that must appear - a regression test for
 * capture itself as its prompts change. Each is matched by words, case aside, and reported as held or not.
 *
 *   behaviours: ["adds two integers"]                      # a behaviour whose text has these words
 *   edges: [{ from: "argparse", to: "add", kind: uses }]   # an edge whose ends' ids or texts have these words
 *   rules: ["exit code"]                                   # a rule whose text has these words
 *   features: [{ name: "add", owns: ["adds two"] }]        # a feature named so, owning behaviours with these words
 */

export interface Expectations {
  behaviours?: string[];
  edges?: Array<{ from: string; to: string; kind?: string }>;
  rules?: string[];
  features?: Array<{ name: string; owns?: string[] }>;
}

export function readExpectations(plainDir: string, root: string): Expectations | undefined {
  for (const file of [join(captureDir(plainDir), "expect.yaml"), join(root, ".turri", "capture", "expect.yaml")]) {
    if (!existsSync(file)) continue;
    try {
      return (loadYaml(readFileSync(file, "utf8")) ?? {}) as Expectations;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const has = (text: string | undefined, words: string) => (text ?? "").toLowerCase().includes(words.toLowerCase());

/** The expectations a step could break, checked against the graph as it stands: what held and what did not. */
export function checkExpectations(expected: Expectations, graph: Graph, step: "cards" | "edges" | "overview" | "features"): { held: number; missed: string[] } {
  const missed: string[] = [];
  let held = 0;
  const tally = (ok: boolean, what: string) => (ok ? (held += 1) : missed.push(what));
  const describe = (id: string) => `${id} ${graph.node(id)?.text ?? graph.node(id)?.name ?? ""}`;
  if (step === "cards") for (const words of expected.behaviours ?? []) tally(graph.all("behaviour").some((node) => has(node.text, words)), `behaviour "${words}"`);
  if (step === "edges") {
    for (const edge of expected.edges ?? []) {
      const found = [...graph.edges.values()].some((candidate) => candidate.status === "active" && (edge.kind === undefined || candidate.kind === edge.kind) && has(describe(candidate.from), edge.from) && candidate.to !== undefined && has(describe(candidate.to), edge.to));
      tally(found, `edge ${edge.from} ${edge.kind ?? "->"} ${edge.to}`);
    }
  }
  if (step === "overview") for (const words of expected.rules ?? []) tally(graph.all("rule").some((node) => has(node.text, words)), `rule "${words}"`);
  if (step === "features") {
    for (const feature of expected.features ?? []) {
      const found = graph.all("feature").some((node) => has(node.name, feature.name) && (feature.owns ?? []).every((words) => graph.out(node.id, "owns").some((edge) => has(graph.node(edge.to!)?.text, words))));
      tally(found, `feature ${feature.name}${(feature.owns ?? []).length > 0 ? ` owning ${feature.owns!.join(", ")}` : ""}`);
    }
  }
  return { held, missed };
}
