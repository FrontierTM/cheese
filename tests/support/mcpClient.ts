import type { Client } from "@modelcontextprotocol/client";

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

export function toolText(result: ToolResult): string {
  const block = result.content.find((entry) => entry.type === "text");
  if (block?.type !== "text") throw new Error("Tool result had no text block");
  return block.text;
}

export function errorCode(result: ToolResult): string {
  const parsed = JSON.parse(toolText(result)) as { error?: { code?: string } };
  return parsed.error?.code ?? "";
}

export async function callTool<T = Record<string, any>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`Tool ${name} failed: ${toolText(result)}`);
  return JSON.parse(toolText(result)) as T;
}
