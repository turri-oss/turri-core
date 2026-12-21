import { ask, BEGIN, createExecutor } from "./pi.ts";

type Executor = Awaited<ReturnType<typeof createExecutor>>;
interface Submission {
  received: () => boolean;
  reminder: () => string;
  onDelta?: (delta: string) => void;
}

/** The submit tool owns the result. Never recover it from the model's prose. */
export async function askForSubmission(session: Executor, request: string, submission: Submission): Promise<void> {
  await ask(session, request, submission.onDelta);
  if (!submission.received()) await ask(session, submission.reminder(), submission.onDelta);
}

/** A single decision, in a fresh conversation. Reviewers reuse askForSubmission across rounds instead. */
export async function runStructuredAgent(
  options: Parameters<typeof createExecutor>[0],
  submission: Submission & { acceptAfterError?: boolean },
): Promise<void> {
  const session = await createExecutor(options);
  try {
    await askForSubmission(session, BEGIN, submission);
  } catch (error) {
    if (!submission.acceptAfterError || !submission.received()) throw error;
  } finally {
    session.dispose();
  }
}
