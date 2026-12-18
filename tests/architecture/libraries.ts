/** Dependencies point left, including within a layer. The first layer must load without pi. */
export const FOUNDATIONS = ["system", "plain", "prompts", "project", "context", "ledger"] as const;
export const LIBRARY_ORDER = [
  ...FOUNDATIONS,
  "sandbox",
  "codebase",
  "models",
  "doctor",
  "agent",
  "workbench",
  "plan",
  "review",
  "healing",
  "regenerate",
  "conformance",
  "skills",
  "pulses",
  "launch",
  "capture",
  "sentinel",
  "chat",
  "session",
  "api",
] as const;
