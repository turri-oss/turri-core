import {
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  sectionMarkdown,
  TEST_REQUIREMENTS,
  type MarshalledPlainSource,
  type ScenarioText,
} from "../plain/index.ts";

/**
 * A module's spec as the prompts read it: the sections every functional spec shares, and a
 * functional spec a module inherits. What the code and the tests are built from is in `records.ts`.
 */

/** The sections a module shares across all its functionalities, as text. */
export interface SharedSections {
  [DEFINITIONS]: string[];
  [NON_FUNCTIONAL_REQUIREMENTS]: string[];
  [TEST_REQUIREMENTS]: string[];
}

/** A functional spec of a base module: documented, not built here. */
export interface BaseSpec {
  module: string;
  funcId: string;
  spec: string;
  conformanceTests?: ScenarioText[];
  acceptanceTests?: ScenarioText[];
}

/** A module's shared sections as they stand, with or without a functional spec to read them through. */
export function sectionsOf(tree: MarshalledPlainSource): SharedSections {
  return {
    [DEFINITIONS]: sectionMarkdown(tree, DEFINITIONS),
    [NON_FUNCTIONAL_REQUIREMENTS]: sectionMarkdown(tree, NON_FUNCTIONAL_REQUIREMENTS),
    [TEST_REQUIREMENTS]: sectionMarkdown(tree, TEST_REQUIREMENTS),
  };
}
