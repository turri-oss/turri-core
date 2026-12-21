import type { AskUserIO, DialogAsked } from "../agent/index.ts";
import type { Frontend } from "./contracts.ts";

/** The front end's `ask` as the dialogs turri's questions are put in, for one chat - or none, outside any. */
export function frontendDialogs(ask: NonNullable<Frontend["ask"]>, chat: string | undefined): AskUserIO {
  const asking = (asked: DialogAsked | undefined) => ({ ...(chat !== undefined ? { chat } : {}), signal: asked?.signal ?? new AbortController().signal });
  return {
    select: (title, options, context, at, asked) =>
      ask({ kind: "select", title, options, ...(context !== undefined ? { context } : {}), ...(at !== undefined ? { at } : {}) }, asking(asked)),
    input: (title, context, asked) => ask({ kind: "input", title, ...(context !== undefined ? { context } : {}) }, asking(asked)),
  };
}

const YES = "Yes";

/** A yes or no put to the person through the front end: true for yes; undefined when they gave no answer. */
export async function askYesNo(ask: NonNullable<Frontend["ask"]>, chat: string | undefined, title: string, body: string): Promise<boolean | undefined> {
  const answer = await ask(
    { kind: "select", title, options: [YES, "No"], context: body },
    { ...(chat !== undefined ? { chat } : {}), signal: new AbortController().signal },
  );
  return answer === undefined ? undefined : answer === YES;
}
