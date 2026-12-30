// conformance tests of plain:recognise-concepts
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain } from "./support/plain.ts";

// conformance scenario definition-body of plain:recognise-concepts
await test("definition-body: extracts trimmed definition text after leading declared concepts", async () => {
  const { definitionText } = await loadPlain();

  assert.strictEqual(definitionText("- :User: is a person who signs up."), "is a person who signs up.");
  assert.strictEqual(definitionText("- :Money: is an amount in euros."), "is an amount in euros.");
  assert.strictEqual(definitionText("- :Order: is what a :User: pays for."), "is what a :User: pays for.");
  assert.strictEqual(definitionText("- :Cart: is the :Order: a :User: is making, priced in :Money:."), "is the :Order: a :User: is making, priced in :Money:.");
  assert.strictEqual(definitionText("- :Person:, :Buyer: **pays** a :User:."), "**pays** a :User:.");
});

// conformance scenario declarations-not-references of plain:recognise-concepts
await test("declarations-not-references: separates leading declarations from body references", async () => {
  const { definitionText, extractConceptsFromDefinition, extractConceptsFromText } = await loadPlain();
  const bullet = "- :Cart: is the :Order: a :User: is making, priced in :Money:.";

  assert.deepStrictEqual(extractConceptsFromDefinition(bullet), [[":Cart:"], []]);
  assert.deepStrictEqual(extractConceptsFromText(definitionText(bullet)), [":Order:", ":User:", ":Money:"]);
});

// conformance scenario unfinished-concept of plain:recognise-concepts
await test("unfinished-concept: identifies trailing unfinished concept or undefined", async () => {
  const { conceptBeingTyped } = await loadPlain();

  assert.deepStrictEqual(conceptBeingTyped("Then :Us"), { typed: ":Us", start: 5 });
  assert.deepStrictEqual(conceptBeingTyped("Then :"), { typed: ":", start: 5 });
  assert.strictEqual(conceptBeingTyped("Then :User:"), undefined);
  assert.strictEqual(conceptBeingTyped("Then :User: and"), undefined);
  assert.deepStrictEqual(conceptBeingTyped("use :Foo_1"), { typed: ":Foo_1", start: 4 });
});

// conformance scenario closing-colon of plain:recognise-concepts
await test("closing-colon: returns half-open offsets and never starts partial at closing colon", async () => {
  const { conceptBeingTyped, findConcepts } = await loadPlain();
  const text = "a :x_2:";

  assert.deepStrictEqual(findConcepts(text), [{ concept: ":x_2:", start: 2, end: 7 }]);
  assert.strictEqual(conceptBeingTyped(text), undefined);
});
