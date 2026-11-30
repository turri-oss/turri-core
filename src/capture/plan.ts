/**
 * How a capture was made, saved with its state before any agent starts: one pipeline, the graph capture. A capture an
 * earlier turri started on another pipeline is not gone on with.
 */
export interface CapturePlan {
  kind: "graph";
  reason: string;
}
