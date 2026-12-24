/** Exercise the coder's actual shell, including its workspace restrictions. */
export async function writeThroughBash(
  session: { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }> },
  path: string,
  content: string,
) {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const result = (await session.tools.find((tool) => tool.name === "bash")!.execute("id", { command: `printf %s ${quote(content)} > ${quote(path)}` })) as {
    details: { exitCode: number };
    content: { text: string }[];
  };
  if (result.details.exitCode !== 0) throw new Error(result.content[0]!.text);
}
