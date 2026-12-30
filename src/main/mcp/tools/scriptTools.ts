import type { McpServer } from "@modelcontextprotocol/server";
import {
  emptyScriptRuntimeStatus,
  type ScriptDefinition,
  type ScriptsSnapshot,
  scriptApiReference,
} from "@shared/scripts";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import {
  CheeseToolError,
  DESTRUCTIVE_ANNOTATIONS,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  unwrap,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

function scriptNotFound(id: string): CheeseToolError {
  return new CheeseToolError({
    code: "script_not_found",
    title: "Script not found",
    message: `No script with id “${id}” exists.`,
    hint: "Call list_scripts to see current script ids.",
  });
}

function statusFor(snapshot: ScriptsSnapshot, id: string) {
  return snapshot.statuses[id] ?? emptyScriptRuntimeStatus("disabled");
}

function scriptSummary(snapshot: ScriptsSnapshot, id: string) {
  const script = snapshot.scripts.find((entry) => entry.id === id);
  if (!script) throw scriptNotFound(id);
  return {
    id: script.id,
    name: script.name,
    description: script.description,
    enabled: script.enabled,
    createdAt: script.createdAt,
    updatedAt: script.updatedAt,
    status: statusFor(snapshot, id),
  };
}

export function registerScriptTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_script_api_reference",
    {
      title: "Get script API reference",
      description:
        "Return the event-driven scripting reference: events, cheese/event/console/timer and Node.js APIs, limits, notes, and a starter example. Read this before writing a script.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => scriptApiReference(),
  );

  registerJsonTool(
    server,
    "list_scripts",
    {
      title: "List scripts",
      description:
        "List saved JavaScript scripts with their enabled state, runtime status (disabled, ready, or error), event/action counters, and console line counts. Sources are omitted; use get_script for the full code.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => {
      const snapshot = backend.getScriptsSnapshot();
      const logCounts = new Map<string, number>();
      for (const entry of snapshot.logs) {
        logCounts.set(entry.scriptId, (logCounts.get(entry.scriptId) ?? 0) + 1);
      }
      return {
        total: snapshot.scripts.length,
        scripts: snapshot.scripts.map((script) => ({
          ...scriptSummary(snapshot, script.id),
          logCount: logCounts.get(script.id) ?? 0,
        })),
      };
    },
  );

  registerJsonTool(
    server,
    "get_script",
    {
      title: "Get one script",
      description:
        "Return one script's full source, metadata, runtime status, and recent console lines (newest last).",
      inputSchema: z.object({ id: z.string().describe("Script id from list_scripts.") }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ id }) => {
      const snapshot = backend.getScriptsSnapshot();
      const script = snapshot.scripts.find((entry) => entry.id === id);
      if (!script) throw scriptNotFound(id);
      return {
        script,
        status: statusFor(snapshot, id),
        logs: snapshot.logs.filter((entry) => entry.scriptId === id),
      };
    },
  );

  registerJsonTool(
    server,
    "save_script",
    {
      title: "Create or update a script",
      description:
        "Validate, compile-check, and save a JavaScript event script. Scripts run with Node.js access (require, process, fs, network) and can drop, rewrite, or send live packets. Rewrites and sends validate packet syntax by default (invalid data is rejected or ignored); the script API exposes explicit unsafe variants for deliberate malformed-packet testing. Without originalId a new script is created (enabled defaults to false); with originalId the existing script is replaced (omitted description/enabled keep their current values). Saving reloads the script when enabled. Enable it with set_script_enabled or include enabled: true only when the user wants it running against the live session.",
      inputSchema: z.object({
        script: z.object({
          name: z.string().describe("Unique script name (up to 64 characters)."),
          description: z.string().optional().describe("Short description (up to 240 characters)."),
          source: z
            .string()
            .describe(
              "JavaScript source using cheese.on(...) handlers. See get_script_api_reference.",
            ),
          enabled: z
            .boolean()
            .optional()
            .describe(
              "Whether the script runs on events. New scripts default to false; updates keep the current value when omitted.",
            ),
        }),
        originalId: z
          .string()
          .nullable()
          .optional()
          .describe("Existing script id to update, or null/omitted to create a new script."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ script, originalId }) => {
      const snapshot = backend.getScriptsSnapshot();
      const existing =
        originalId != null ? snapshot.scripts.find((entry) => entry.id === originalId) : undefined;
      if (originalId != null && !existing) throw scriptNotFound(originalId);
      const input: ScriptDefinition = {
        name: script.name,
        description: script.description ?? existing?.description ?? "",
        source: script.source,
        enabled: script.enabled ?? existing?.enabled ?? false,
      };
      const saved = unwrap(backend.saveScript(input, originalId ?? null));
      return {
        script: saved.script,
        status: statusFor(saved.snapshot, saved.script.id),
      };
    },
  );

  registerJsonTool(
    server,
    "delete_script",
    {
      title: "Delete a script",
      description:
        "Delete one saved script and its console lines. Stops it immediately if running.",
      inputSchema: z.object({ id: z.string().describe("Script id from list_scripts.") }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => {
      const result = unwrap(backend.deleteScript(id));
      return {
        deleted: true,
        id,
        remaining: result.snapshot.scripts.length,
      };
    },
  );

  registerJsonTool(
    server,
    "set_script_enabled",
    {
      title: "Enable or disable a script",
      description:
        "Start or stop a saved script. Enabling compiles and runs its top-level code immediately; disabling unloads it and clears its timers. Enabling a script can change or inject live packets.",
      inputSchema: z.object({
        id: z.string().describe("Script id from list_scripts."),
        enabled: z.boolean(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ id, enabled }) => {
      const result = unwrap(backend.setScriptEnabled(id, enabled));
      return {
        script: scriptSummary(result.snapshot, id),
      };
    },
  );

  registerJsonTool(
    server,
    "get_script_logs",
    {
      title: "Get script console lines",
      description:
        "Return recent script console lines (console.log/info/warn/error/debug, runtime errors, warnings) in chronological order, optionally scoped to one script and limited to the newest N entries.",
      inputSchema: z.object({
        scriptId: z.string().optional().describe("Limit to one script id."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(250)
          .default(100)
          .describe("Return at most this many of the newest lines."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ scriptId, limit }) => {
      const snapshot = backend.getScriptsSnapshot();
      if (scriptId !== undefined && !snapshot.scripts.some((entry) => entry.id === scriptId)) {
        throw scriptNotFound(scriptId);
      }
      const filtered =
        scriptId === undefined
          ? snapshot.logs
          : snapshot.logs.filter((entry) => entry.scriptId === scriptId);
      const logs = filtered.slice(-limit);
      return { total: filtered.length, logs };
    },
  );

  registerJsonTool(
    server,
    "clear_script_logs",
    {
      title: "Clear script console lines",
      description: "Clear stored console lines for all scripts or for one script id.",
      inputSchema: z.object({
        scriptId: z.string().nullable().optional().describe("Script id, or null/omitted for all."),
      }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    ({ scriptId }) => {
      unwrap(backend.clearScriptLogs(scriptId ?? null));
      return { cleared: true, scriptId: scriptId ?? null };
    },
  );
}
