// :Project:
// func-id: recognize-project-errors

import type { TestingStep } from "./testing-steps.ts";

const TURRI_ERROR_MARKER = Symbol.for("turri.error");

/**
 * What turri throws when a call cannot be made as asked - a broken precondition, never an expected outcome (those are
 * returned). A front end tells them apart by `code`, and recognises one with `isTurriError` rather than `instanceof`:
 * a front end and a package it depends on can each have their own copy of turri installed.
 */
export type TurriErrorCode =
  /** A config.turri.yaml that does not parse: nothing is started on it. */
  | "config-invalid"
  /** Asked of turri but refused: a module that cannot be built as it is, conformance tests turned off, two options that exclude each other. */
  | "refused"
  /** No room for another chat. */
  | "chat-limit"
  /** A chat asked of a session with no front end, which has none. */
  | "no-chat"
  /** A handle to a chat that has been closed. */
  | "chat-closed"
  /** A chat, a job, a notice, a module or a functional spec named that is not there. */
  | "not-found"
  /**
   * Conformance tests asked for while a step of adding them is still to take - the test reqs, the conformance testing
   * script, the scenarios: the steps, in `testingSteps`, for the chat to take, as /conform has it take them.
   */
  | "testing-steps"
  /** A front end's session made without turri's extension built into it. */
  | "extension-not-built"
  /** A second session opened in a process that has one open. */
  | "session-open"
  /** Stopped through its signal before it was done. */
  | "aborted";

/** The steps of adding tests a module still has to take before its conformance tests can be written. */
export interface MissingTestingSteps {
  module: string;
  /** In the order they are taken: the test reqs, the conformance testing script, the scenarios - those still to take. */
  steps: TestingStep[];
}

export class TurriError extends Error {
  readonly code: TurriErrorCode;
  /** For `testing-steps`: the module, and the steps of adding tests it still has to take, in their order. */
  readonly testingSteps?: MissingTestingSteps;

  constructor(
    code: TurriErrorCode,
    message: string,
    options?: {
      cause?: unknown;
      testingSteps?: MissingTestingSteps;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "TurriError";
    this.code = code;
    if (options?.testingSteps !== undefined) {
      this.testingSteps = options.testingSteps;
    }
  }
}

Object.defineProperty(TurriError.prototype, TURRI_ERROR_MARKER, {
  value: true,
  enumerable: false,
  writable: false,
  configurable: false,
});

/** Whether `error` is a TurriError - from this copy of turri or another - and, given `code`, one with that code. */
export function isTurriError(error: unknown, code?: TurriErrorCode): error is TurriError {
  if (typeof error !== "object" || error === null) return false;
  if ((error as Record<symbol, unknown>)[TURRI_ERROR_MARKER] !== true) return false;
  if (code !== undefined) {
    return (error as { code?: unknown }).code === code;
  }
  return true;
}
