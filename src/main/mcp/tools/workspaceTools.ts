import type { McpServer } from "@modelcontextprotocol/server";
import { CAPTURE_GENERATOR } from "@shared/contracts/captureFiles";
import type { AppPreferences, ConnectionSettings } from "@shared/contracts/models";
import { QUALIFIER_KEYS } from "@shared/search";
import { z } from "zod";
import type { AppService } from "@/main/app/AppService";
import { buildSearchSyntaxMarkdown, SEARCH_LANGUAGE } from "@/main/mcp/searchSyntax";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import { summarizeInterceptSnapshot } from "./interceptTools";
import {
  DESTRUCTIVE_ANNOTATIONS,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  registerJsonTool,
  unwrap,
  WRITE_ANNOTATIONS,
} from "./toolUtils";

const settingsFields = {
  targetHost: z.string().optional().describe("Target Minecraft server hostname or host:port."),
  targetPort: z.number().int().min(1).max(65535).optional(),
  version: z.string().optional().describe("Minecraft Java version label from get_catalog."),
  listenHost: z.string().optional().describe("Local proxy listen address (IPv4/hostname)."),
  listenPort: z.number().int().min(1).max(65535).optional(),
  spoofHost: z.string().optional().describe("Optional handshake host override; empty disables."),
  spoofUuid: z.string().optional().describe("Optional spoofed UUID; empty disables."),
  forgeFml: z.string().optional().describe("Optional Forge FML marker (for example FML3)."),
  selectedAccountId: z.union([z.string(), z.null()]).optional(),
};

function mergeSettings(
  current: ConnectionSettings,
  patch: Partial<ConnectionSettings>,
): ConnectionSettings {
  return {
    targetHost: patch.targetHost ?? current.targetHost,
    targetPort: patch.targetPort ?? current.targetPort,
    version: patch.version ?? current.version,
    listenHost: patch.listenHost ?? current.listenHost,
    listenPort: patch.listenPort ?? current.listenPort,
    spoofHost: patch.spoofHost ?? current.spoofHost,
    spoofUuid: patch.spoofUuid ?? current.spoofUuid,
    forgeFml: patch.forgeFml ?? current.forgeFml,
    selectedAccountId:
      patch.selectedAccountId !== undefined ? patch.selectedAccountId : current.selectedAccountId,
  };
}

function redactAccount<T extends { authKey?: string }>(account: T): Omit<T, "authKey"> {
  const { authKey: _authKey, ...safe } = account;
  return safe;
}

export function registerWorkspaceTools(server: McpServer, backend: AppService): void {
  registerJsonTool(
    server,
    "get_overview",
    {
      title: "Get Cheese overview",
      description:
        "Summarize the live workspace: proxy state, capture size, accounts, filters, codecs, scripts, intercept queue, Mineflayer bots and sessions, logging, preferences, and MCP server status. Start here before searching or exporting.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => {
      const bootstrap = backend.getBootstrap();
      const stats = computeCaptureStats(bootstrap.packets);
      const customCodecs = bootstrap.codecs.filter((codec) => codec.source === "custom");
      const bots = backend.getBotsSnapshot();
      return {
        app: { name: "Cheese", generator: CAPTURE_GENERATOR },
        proxy: bootstrap.proxy,
        capture: {
          packets: bootstrap.packets.length,
          versions: stats.versions,
          bytes: stats.totalBytes,
          firstTimestamp: stats.firstTimestamp,
          lastTimestamp: stats.lastTimestamp,
          generation: bootstrap.captureGeneration,
        },
        settings: bootstrap.settings,
        accounts: bootstrap.accounts.map(redactAccount),
        filters: {
          count: bootstrap.filters.length,
          enabled: bootstrap.filters.filter((filter) => filter.enabled).length,
          profiles: bootstrap.profiles.length,
          activeProfileId: bootstrap.activeProfileId,
          hiddenPacketTypeVersions: Object.keys(bootstrap.hiddenPacketTypes).length,
        },
        codecs: {
          total: bootstrap.codecs.length,
          builtin: bootstrap.codecs.length - customCodecs.length,
          custom: customCodecs.length,
          customEnabled: customCodecs.filter((codec) => codec.enabled).length,
        },
        scripts: {
          total: bootstrap.scripts.scripts.length,
          enabled: bootstrap.scripts.scripts.filter((script) => script.enabled).length,
          errors: bootstrap.scripts.scripts.filter(
            (script) => script.enabled && bootstrap.scripts.statuses[script.id]?.state === "error",
          ).length,
          logLines: bootstrap.scripts.logs.length,
        },
        intercept: summarizeInterceptSnapshot(backend.getInterceptSnapshot()),
        logging: { status: bootstrap.logStatus, preferences: bootstrap.preferences.logging },
        preferences: {
          ...bootstrap.preferences,
          mcp: { ...bootstrap.preferences.mcp, authToken: "[redacted]" },
        },
        bots: { total: bots.total, active: bots.active, ready: bots.ready },
        mcpServer: backend.getMcpStatus(),
        mcpUsage: backend.getMcpUsage(),
        wikiUrl: bootstrap.wikiUrl,
      };
    },
  );

  registerJsonTool(
    server,
    "get_search_syntax",
    {
      title: "Describe packet search syntax",
      description:
        "Return the complete Cheese packet search language reference: operators, qualifiers, text scopes, aliases, limits, and examples. Use this before building complex search_packets queries.",
      inputSchema: z.object({ format: z.enum(["json", "markdown"]).default("json") }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ format }) =>
      format === "markdown"
        ? { format, markdown: buildSearchSyntaxMarkdown() }
        : { format, ...SEARCH_LANGUAGE, qualifierKeys: QUALIFIER_KEYS },
  );

  registerJsonTool(
    server,
    "get_catalog",
    {
      title: "Get supported Minecraft versions",
      description:
        "Return the Minecraft Java versions supported by this Cheese build and the default version.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getBootstrap().catalog,
  );

  registerJsonTool(
    server,
    "get_proxy_state",
    {
      title: "Get proxy state",
      description:
        "Return whether the Minecraft proxy is listening, its local/target endpoints, whether a session is active, version, and selected account.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getProxyState(),
  );

  registerJsonTool(
    server,
    "get_log_status",
    {
      title: "Get file logging status",
      description:
        "Return the resolved log folder, active log file path, last log error, and current logging preferences.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => ({ status: backend.getLogStatus(), preferences: backend.getPreferences().logging }),
  );

  registerJsonTool(
    server,
    "get_settings",
    {
      title: "Get connection settings",
      description:
        "Return persisted connection settings: target server, listen address, Minecraft version, spoofing, Forge FML marker, and selected account.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getSettings(),
  );

  registerJsonTool(
    server,
    "update_settings",
    {
      title: "Update connection settings",
      description:
        "Merge partial connection-setting changes into the persisted settings. Changes are validated again when starting the proxy.",
      inputSchema: z.object(settingsFields),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    (args) => {
      const next = mergeSettings(backend.getSettings(), args);
      return unwrap(backend.updateSettings(next));
    },
  );

  registerJsonTool(
    server,
    "get_preferences",
    {
      title: "Get app preferences",
      description:
        "Return transfer redirect policy, chat signing policy, logging settings, interface preferences, and MCP server settings (including the local auth token).",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getPreferences(),
  );

  registerJsonTool(
    server,
    "update_preferences",
    {
      title: "Update app preferences",
      description:
        "Update transfer redirects, secure chat signing, logging, or interface preferences. The embedded MCP server configuration is intentionally managed from Cheese Settings so a tool call cannot cut off its own connection.",
      inputSchema: z.object({
        transferRedirects: z.enum(["ask", "allow", "deny"]).optional(),
        chatSigning: z.enum(["auto", "off"]).optional(),
        logging: z
          .object({
            fileEnabled: z.boolean().optional(),
            directory: z.string().optional(),
            format: z.enum(["text", "jsonl"]).optional(),
            includeDecoded: z.boolean().optional(),
            maxFileSizeMb: z.number().int().optional(),
          })
          .optional(),
        ui: z
          .object({
            scale: z.number().optional(),
            monitorListWidth: z.union([z.number().int(), z.null()]).optional(),
          })
          .optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const current = backend.getPreferences();
      const next: AppPreferences = {
        transferRedirects: args.transferRedirects ?? current.transferRedirects,
        chatSigning: args.chatSigning ?? current.chatSigning,
        logging: { ...current.logging, ...(args.logging ?? {}) },
        ui: { ...current.ui, ...(args.ui ?? {}) },
        mcp: current.mcp,
      };
      return unwrap(await backend.updatePreferences(next));
    },
  );

  registerJsonTool(
    server,
    "list_accounts",
    {
      title: "List Minecraft accounts",
      description:
        "List saved offline and Microsoft accounts. Opaque auth-cache keys are omitted; Microsoft tokens are never exposed.",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => backend.getAccounts().map(redactAccount),
  );

  registerJsonTool(
    server,
    "add_offline_account",
    {
      title: "Add offline account",
      description:
        "Add an offline-mode Minecraft account by username and select it. Blocked while the proxy is listening or starting.",
      inputSchema: z.object({
        username: z
          .string()
          .describe(
            "3–30 letters, numbers, or underscores; must be unique among offline accounts.",
          ),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => unwrap(backend.addOfflineAccount(args.username)),
  );

  registerJsonTool(
    server,
    "delete_account",
    {
      title: "Delete account",
      description:
        "Remove a saved Minecraft account and its cached credentials. Blocked while the proxy is listening or starting.",
      inputSchema: z.object({ id: z.string().describe("Account id from list_accounts.") }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ id }) => unwrap(await backend.deleteAccount(id)),
  );

  registerJsonTool(
    server,
    "start_microsoft_sign_in",
    {
      title: "Start Microsoft device-code sign-in",
      description:
        "Begin Microsoft device-code authentication. Returns a user code and verification URL; then call save_microsoft_account with the flowId after approving in a browser.",
      inputSchema: z.object({}),
      annotations: WRITE_ANNOTATIONS,
    },
    async () => unwrap(await backend.startMicrosoftSignIn()),
  );

  registerJsonTool(
    server,
    "save_microsoft_account",
    {
      title: "Save Microsoft account",
      description:
        "Complete a Microsoft sign-in started by start_microsoft_sign_in and select the resulting account.",
      inputSchema: z.object({ flowId: z.string() }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ flowId }) => unwrap(backend.microsoftAuthSave(flowId)),
  );

  registerJsonTool(
    server,
    "cancel_microsoft_sign_in",
    {
      title: "Cancel Microsoft sign-in",
      description: "Cancel a pending Microsoft device-code sign-in flow.",
      inputSchema: z.object({ flowId: z.string() }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ flowId }) => unwrap(await backend.microsoftAuthCancel(flowId)),
  );

  registerJsonTool(
    server,
    "start_listening",
    {
      title: "Start proxy listener",
      description:
        "Start the local Minecraft proxy using saved connection settings, optionally overriding any connection fields in this call. Returns proxy state and the settings that were applied.",
      inputSchema: z.object(settingsFields),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const next = mergeSettings(backend.getSettings(), args);
      const result = unwrap(await backend.startListening(next));
      return { ...result, settings: backend.getSettings() };
    },
  );

  registerJsonTool(
    server,
    "stop_listening",
    {
      title: "Stop proxy listener",
      description:
        "Stop the proxy listener and disconnect the active session. Captured packets remain in memory.",
      inputSchema: z.object({}),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async () => unwrap(await backend.stopListening()),
  );

  registerJsonTool(
    server,
    "list_pending_transfers",
    {
      title: "List pending transfer redirects",
      description:
        "List server transfer redirect prompts currently waiting for an allow/deny answer (when transferRedirects is set to ask).",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => ({ transfers: backend.getPendingTransfers() }),
  );

  registerJsonTool(
    server,
    "respond_transfer",
    {
      title: "Respond to transfer redirect",
      description:
        "Answer a pending server transfer redirect prompt with allow, always_allow, or deny.",
      inputSchema: z.object({
        requestId: z.string(),
        decision: z.enum(["allow", "always_allow", "deny"]),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    ({ requestId, decision }) => unwrap(backend.respondTransfer(requestId, decision)),
  );

  registerJsonTool(
    server,
    "resend_packet",
    {
      title: "Resend captured packet",
      description:
        "Re-send a captured configuration/play packet to the upstream server through the active proxy session. This can affect server state; only use deliberately.",
      inputSchema: z.object({ id: z.number().int().positive() }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) => unwrap(backend.resendPacket(id)),
  );

  registerJsonTool(
    server,
    "get_packet_types",
    {
      title: "List packet types for a version",
      description:
        "Return every packet name, numeric id, protocol state, and direction known for one Minecraft version.",
      inputSchema: z.object({
        version: z.string().describe("Version label from get_catalog, for example 1.20.4."),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ version }) => unwrap(backend.getPacketTypes(version)),
  );
}
