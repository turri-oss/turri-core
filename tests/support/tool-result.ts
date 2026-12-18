/** A tool expected to reply with text must not silently return an image or an empty result. */
export function firstText(result: { content: readonly ({ type: "text"; text: string } | { type: "image" })[] }): string {
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("Expected the tool's first content block to be text");
  return first.text;
}
