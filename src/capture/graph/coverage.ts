import { assemble } from "../assemble.ts";
import { interfaceGaps } from "../interface.ts";
import type { CodeMap } from "../map.ts";
import type { CaptureState, InterfaceSurface } from "../state.ts";
import type { Graph } from "./graph.ts";

/**
 * Step 10 of the graph capture (docs/capture.md, "10. Coverage"): the guarantee that nothing a card saw, a test checks or
 * a doc describes falls through unnoticed - questions to the graph, by code, in seconds. What it finds fans out: a gap
 * writer for behaviours and interface no feature holds; the rest is said in the report.
 */

export interface Coverage {
  /** Behaviours captured by no spec, dropped by no writer, an instance of no rule and no plumbing. */
  uncaptured: string[];
  /** Interface the ***plain names nowhere, by part. */
  interface: Array<InterfaceSurface & { part: string }>;
  /** Doc statements whose behaviours no spec captures. */
  undocumented: string[];
  /** Tests that touch several features, and the features. */
  spanning: Array<{ test: string; features: string[] }>;
  /** Needs no agent connected. */
  unresolved: number;
  /** Behaviours with no edges and no entry: suspect. */
  suspect: string[];
  /** Files a behaviour loads that are not carried; carried files nothing loads. */
  loadsNotCarried: string[];
  carriedUnloaded: string[];
  /** Concepts of the glossary used nowhere in the ***plain. */
  unusedConcepts: string[];
}

export function coverage(graph: Graph, state: CaptureState, map: CodeMap): Coverage {
  const accounted = (id: string) => graph.into(id, "captures", "drops", "instance").some((edge) => graph.node(edge.from) !== undefined || edge.from.startsWith("spec:")) || graph.node(id)?.plumbing !== undefined;
  const behaviours = graph.all("behaviour");
  const uncaptured = behaviours.filter((node) => !accounted(node.id)).map((node) => node.id);
  const assembly = assemble(state);
  const ownerOf = (behaviour: string) => graph.into(behaviour, "owns").map((edge) => edge.from)[0];
  const spanning = graph
    .all("test")
    .map((test) => ({ test: test.id, features: [...new Set(graph.out(test.id, "tests").map((edge) => ownerOf(edge.to!)).filter((owner): owner is string => owner !== undefined))] }))
    .filter((item) => item.features.length > 1);
  const undocumented = graph.all("doc").filter((doc) => graph.out(doc.id, "documents").some((edge) => !accounted(edge.to!))).map((doc) => doc.id);
  const suspect = behaviours.filter((node) => graph.out(node.id).length === 0 && graph.into(node.id, "exposes").length === 0 && node.plumbing === undefined).map((node) => node.id);
  const carried = new Set(state.carried ?? []);
  const loads = graph.edgesOf("loads").map((edge) => edge.to!.replace(/^file:/, ""));
  const plain = assembly.modules.flatMap((module) => module.features.flatMap((feature) => feature.specs.flatMap((spec) => [spec.text, ...spec.conformance.map((scenario) => scenario.text), ...spec.acceptance.map((scenario) => scenario.text)]))).join("\n");
  const unusedConcepts = (state.survey?.parts ?? []).flatMap((part) => part.definitions.map((definition) => definition.concept)).filter((concept) => !plain.includes(concept));
  // A library's name that is an entry of a written feature is covered by it: a helper is written as part of its capability,
  // whether its own name is in the ***plain or not - never a gap writer's to write again.
  const writtenHelpers = new Set(
    graph
      .all("feature")
      .filter((feature) => feature.phase === "written")
      .flatMap((feature) => graph.into(feature.id, "seeds", "attaches").map((edge) => graph.node(edge.from)))
      .filter((entry): entry is NonNullable<typeof entry> => entry?.type === "export")
      .flatMap((entry) => [entry.name!, ...(entry.aliases ?? [])].map((name) => name.split(".").at(-1)!)),
  );
  return {
    uncaptured,
    interface: interfaceGaps(map, state, assembly).filter((surface) => !(surface.kind === "export" && writtenHelpers.has(surface.name))),
    undocumented,
    spanning,
    unresolved: graph.unresolved().length,
    suspect,
    loadsNotCarried: [...new Set(loads.filter((path) => !carried.has(path) && map.files.some((file) => file.path === path)))],
    carriedUnloaded: [...carried].filter((path) => !loads.includes(path)),
    unusedConcepts,
  };
}

/** Coverage in the report's words. */
export function coverageLines(found: Coverage): string[] {
  const lines: string[] = [];
  lines.push(found.uncaptured.length === 0 ? "- Every behaviour a card named is captured, dropped with why, a rule's or plumbing." : `- Behaviours still neither captured nor dropped: ${found.uncaptured.join(", ")}.`);
  lines.push(found.interface.length === 0 ? "- Every interface entry is named in the ***plain." : `- Interface named nowhere: ${found.interface.map((surface) => `\`${surface.name}\` (${surface.path})`).join(", ")}.`);
  if (found.undocumented.length > 0) lines.push(`- Doc statements whose behaviour no spec captures: ${found.undocumented.join(", ")}.`);
  if (found.spanning.length > 0) lines.push(`- Tests that touch several features: ${found.spanning.map((item) => `${item.test} (${item.features.join(", ")})`).join("; ")}.`);
  lines.push(`- Needs no agent could connect: ${found.unresolved}.`);
  if (found.suspect.length > 0) lines.push(`- Behaviours with no edge and no entry, suspect: ${found.suspect.join(", ")}.`);
  if (found.loadsNotCarried.length > 0) lines.push(`- Loaded but not carried, so carried now: ${found.loadsNotCarried.join(", ")}.`);
  if (found.carriedUnloaded.length > 0) lines.push(`- Carried, and loaded by nothing the cards saw: ${found.carriedUnloaded.join(", ")}.`);
  if (found.unusedConcepts.length > 0) lines.push(`- Concepts of the glossary no functional spec names: ${found.unusedConcepts.join(", ")}.`);
  return lines;
}
