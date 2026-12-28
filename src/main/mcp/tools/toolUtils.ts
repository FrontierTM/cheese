import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import type { ActionResult, AppError } from "@shared/contracts/models";
import type { McpCallKind } from "@shared/mcp/usage";
import type { z } from "zod";
import type { McpCallHandle, McpUsageTracker } from "../McpUsageTracker";

const trackers = new WeakMap<McpServer, McpUsageTracker>();

/** Attach a usage tracker to a server so every registered tool reports live calls. */
export function attachMcpUsageTracker(server: McpServer, tracker?: McpUsageTracker): void {
  if (tracker) trackers.set(server, tracker);
}

export function beginTrackedCall(
  server: McpServer,
  kind: McpCallKind,
  name: string,
): McpCallHandle | null {
  return trackers.get(server)?.beginCall(kind, name) ?? null;
}

export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const IDEMPOTENT_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export class CheeseToolError extends Error {
  constructor(readonly appError: AppError) {
    super(appError.message);
    this.name = "CheeseToolError";
  }
}

/** Unwrap an AppService ActionResult or throw a structured tool error. */
export function unwrap<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new CheeseToolError(result.error);
  return result.data;
}

export function toolSuccess(data: unknown) {
  let text: string;
  try {
    text = JSON.stringify(data, null, 2) ?? "null";
  } catch (error) {
    text = JSON.stringify({
      error: {
        code: "serialization_failed",
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
  return { content: [{ type: "text" as const, text }] };
}

export function toolFailure(error: AppError) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            error: {
              code: error.code,
              title: error.title,
              message: error.message,
              ...(error.hint ? { hint: error.hint } : {}),
              ...(error.context ? { context: error.context } : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}

export interface JsonToolConfig<Shape extends z.ZodRawShape> {
  title: string;
  description: string;
  inputSchema: z.ZodObject<Shape>;
  annotations?: ToolAnnotations;
}

/**
 * Register a tool whose handler returns plain JSON data. Successful results are
 * serialized as pretty JSON text; ActionResult failures and thrown errors are
 * returned as `isError: true` tool results the model can recover from.
 */
export function registerJsonTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  config: JsonToolConfig<Shape>,
  handler: (args: z.infer<z.ZodObject<Shape>>) => unknown | Promise<unknown>,
): void {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.inputSchema,
      ...(config.annotations ? { annotations: config.annotations } : {}),
    },
    async (args) => {
      const call = beginTrackedCall(server, "tool", name);
      try {
        const result = toolSuccess(await handler(args));
        call?.finish("ok");
        return result;
      } catch (error) {
        if (error instanceof CheeseToolError) {
          call?.finish("error", error.appError.message);
          return toolFailure(error.appError);
        }
        const message = error instanceof Error ? error.message : String(error);
        call?.finish("error", message);
        return toolFailure({
          code: "tool_error",
          title: `${config.title} failed`,
          message,
        });
      }
    },
  );
}
