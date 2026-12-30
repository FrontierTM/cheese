// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { CODEC_MANIFEST_EXAMPLE } from "@shared/codecs";
import { generateMcpAuthToken } from "@shared/settings/mcp";
import { AppService } from "@/main/app/AppService";
import { PreferencesStore } from "@/main/storage/AppStorage";
import { getFreePort, makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupApp(dataDir?: string, downloadsDir?: string) {
  const root = makeTempDir("mcp");
  cleanups.push(root);
  const resolvedDataDir = dataDir ?? join(root, "data");
  const resolvedDownloadsDir = downloadsDir ?? join(root, "downloads");
  const service = new AppService({
    dataDir: resolvedDataDir,
    downloadsDir: resolvedDownloadsDir,
    emit: () => undefined,
    configWatchIntervalMs: 0,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
  });
  return { root, dataDir: resolvedDataDir, downloadsDir: resolvedDownloadsDir, service };
}

async function enableMcp(service: AppService, port: number, token: string) {
  return service.updatePreferences({
    ...service.getPreferences(),
    mcp: { enabled: true, port, authToken: token },
  });
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function rawPost(url: string, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
}

async function connectClient(url: string, token: string) {
  const client = new Client({ name: "cheese-mcp-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    authProvider: { token: async () => token },
  });
  await client.connect(transport);
  return { client, transport };
}

function toolText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const block = result.content.find((entry) => entry.type === "text");
  if (block?.type !== "text") throw new Error("Tool result had no text block");
  return block.text;
}

async function callTool<T = Record<string, unknown>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(`Tool ${name} failed: ${toolText(result)}`);
  }
  return JSON.parse(toolText(result)) as T;
}

async function waitForCapture(service: AppService, predicate: (name: string) => boolean) {
  await waitUntil(
    () => service.getBootstrap().packets.some((packet) => predicate(packet.name)),
    6000,
    "MCP test packet capture",
  );
}

async function connectEnabledMcp() {
  const { service } = setupApp();
  const port = await getFreePort();
  const token = generateMcpAuthToken();
  const enabled = await enableMcp(service, port, token);
  expect(enabled.ok).toBe(true);
  if (!enabled.ok) throw new Error(enabled.error.message);
  const { client } = await connectClient(enabled.data.mcpStatus.url!, token);
  return { service, client };
}

describe("embedded MCP server security and lifecycle", () => {
  test("requires bearer auth, validates host/origin, and exposes tools, resources, and prompts", async () => {
    const { service } = setupApp();
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const enabled = await enableMcp(service, port, token);
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    expect(enabled.data.mcpStatus).toMatchObject({
      status: "listening",
      host: "127.0.0.1",
      port,
      url: `http://127.0.0.1:${port}/mcp`,
      lastError: null,
    });
    const url = enabled.data.mcpStatus.url!;

    const unauthenticated = await rawPost(url);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toContain("Bearer");
    const wrongToken = await rawPost(url, authHeaders("wrong-token"));
    expect(wrongToken.status).toBe(401);
    const badOrigin = await rawPost(url, {
      ...authHeaders(token),
      Origin: "https://evil.example",
    });
    expect(badOrigin.status).toBe(403);
    const badPath = await fetch(`http://127.0.0.1:${port}/not-mcp`, { method: "POST" });
    expect(badPath.status).toBe(404);

    const { client } = await connectClient(url, token);
    try {
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      expect(names).toContain("get_search_syntax");
      expect(names).toContain("search_packets");
      expect(names).toContain("get_packet");
      expect(names).toContain("export_everything");
      expect(names).toContain("export_packets");
      expect(names).toContain("create_filter");
      expect(names).toContain("save_codec");
      expect(names).toContain("get_script_api_reference");
      expect(names).toContain("list_scripts");
      expect(names).toContain("get_script");
      expect(names).toContain("save_script");
      expect(names).toContain("delete_script");
      expect(names).toContain("set_script_enabled");
      expect(names).toContain("get_script_logs");
      expect(names).toContain("clear_script_logs");
      expect(names).toContain("get_intercept_snapshot");
      expect(names).toContain("set_intercept_enabled");
      expect(names).toContain("save_intercept_rule");
      expect(names).toContain("delete_intercept_rule");
      expect(names).toContain("set_intercept_rule_enabled");
      expect(names).toContain("get_intercept_packet");
      expect(names).toContain("resume_intercept_packet");
      expect(names).toContain("drop_intercept_packet");
      expect(names).toContain("start_listening");
      expect(names.length).toBeGreaterThanOrEqual(71);
      const searchTool = tools.tools.find((tool) => tool.name === "search_packets");
      expect(searchTool?.annotations?.readOnlyHint).toBe(true);
      const clearTool = tools.tools.find((tool) => tool.name === "clear_packets");
      expect(clearTool?.annotations?.destructiveHint).toBe(true);

      const resources = await client.listResources();
      const uris = resources.resources.map((resource) => resource.uri);
      expect(uris).toContain("cheese://overview");
      expect(uris).toContain("cheese://search-syntax");
      expect(uris).toContain("cheese://filters");
      expect(uris).toContain("cheese://codecs");
      expect(uris).toContain("cheese://stats");
      expect(uris).toContain("cheese://scripts");
      expect(uris).toContain("cheese://script-api");
      expect(uris).toContain("cheese://intercept");
      const interceptResource = await client.readResource({ uri: "cheese://intercept" });
      const interceptBlock = interceptResource.contents[0];
      const interceptPayload = JSON.parse(
        interceptBlock && "text" in interceptBlock ? interceptBlock.text : "{}",
      ) as {
        config: { enabled: boolean; rules: Array<{ id: string }> };
        queue: unknown[];
        pausedId: string | null;
        pausedPacket: unknown;
      };
      expect(interceptPayload.config.enabled).toBe(false);
      expect(interceptPayload.config.rules.some((rule) => rule.id === "rule-all")).toBe(true);
      expect(interceptPayload.queue).toEqual([]);
      expect(interceptPayload.pausedId).toBeNull();
      expect(interceptPayload.pausedPacket).toBeNull();
      const syntax = await client.readResource({ uri: "cheese://search-syntax" });
      const syntaxBlock = syntax.contents[0];
      expect(syntaxBlock && "text" in syntaxBlock ? syntaxBlock.text : "").toContain("packet:");

      const prompts = await client.listPrompts();
      const promptNames = prompts.prompts.map((prompt) => prompt.name);
      expect(promptNames).toContain("analyze_capture");
      expect(promptNames).toContain("write_script");
      const prompt = await client.getPrompt({
        name: "find_and_export",
        arguments: { query: "packet:keep_alive" },
      });
      const firstMessage = prompt.messages[0];
      expect(firstMessage?.content.type === "text" ? firstMessage.content.text : "").toContain(
        "packet:keep_alive",
      );

      const overview = await callTool<{
        proxy: { status: string };
        capture: { packets: number };
        scripts: { total: number; enabled: number; errors: number; logLines: number };
        intercept: {
          enabled: boolean;
          rules: number;
          enabledRules: number;
          held: number;
          paused: boolean;
          queued: number;
        };
        mcpServer: { status: string; url: string };
      }>(client, "get_overview");
      expect(overview.proxy.status).toBe("stopped");
      expect(overview.capture.packets).toBe(0);
      expect(overview.scripts).toEqual({ total: 0, enabled: 0, errors: 0, logLines: 0 });
      expect(overview.intercept).toEqual({
        enabled: false,
        rules: 1,
        enabledRules: 1,
        held: 0,
        paused: false,
        queued: 0,
      });
      expect(overview.mcpServer).toMatchObject({ status: "listening", url });

      const language = await callTool<{
        qualifierKeys: string[];
        qualifiers: Record<string, string>;
      }>(client, "get_search_syntax");
      expect(language.qualifierKeys).toContain("packet");
      expect(language.qualifiers.hex).toContain("Raw bytes");
      const markdown = await callTool<{ markdown: string }>(client, "get_search_syntax", {
        format: "markdown",
      });
      expect(markdown.markdown).toContain("# Cheese packet search syntax");

      const catalog = await callTool<{ versions: string[]; defaultVersion: string }>(
        client,
        "get_catalog",
      );
      expect(catalog.versions.length).toBeGreaterThan(0);

      const added = await callTool<{
        account: { id: string; username: string };
        settings: { selectedAccountId: string };
      }>(client, "add_offline_account", { username: "McpTester" });
      expect(added.account.username).toBe("McpTester");
      expect(added.settings.selectedAccountId).toBe(added.account.id);
      const accounts = await callTool<Array<{ id: string; authKey?: string }>>(
        client,
        "list_accounts",
      );
      expect(accounts.some((account) => account.id === added.account.id)).toBe(true);
      expect(accounts.every((account) => account.authKey === undefined)).toBe(true);

      const updatedSettings = await callTool<{
        settings: { forgeFml: string; targetHost: string };
      }>(client, "update_settings", { forgeFml: "FML3", targetHost: "mc.example.test" });
      expect(updatedSettings.settings.forgeFml).toBe("FML3");
      expect(updatedSettings.settings.targetHost).toBe("mc.example.test");

      const prefs = await callTool<{
        preferences: { chatSigning: string };
        logStatus: { resolvedDirectory: string };
      }>(client, "update_preferences", { chatSigning: "off" });
      expect(prefs.preferences.chatSigning).toBe("off");
      expect(service.getPreferences().chatSigning).toBe("off");

      const filter = await callTool<{ filter: { id: string; name: string } }>(
        client,
        "create_filter",
        {
          filter: {
            name: "MCP keep alive",
            description: "Created through MCP",
            query: "packet:keep_alive",
            color: "mint",
            enabled: false,
            actions: { highlight: true, alert: "off", capture: "keep" },
          },
        },
      );
      const toggled = await callTool<{ filters: Array<{ id: string; enabled: boolean }> }>(
        client,
        "set_filter_enabled",
        { id: filter.filter.id, enabled: true },
      );
      expect(toggled.filters.find((entry) => entry.id === filter.filter.id)?.enabled).toBe(true);
      const filterConfig = await callTool<{
        filters: Array<{ id: string }>;
        recentSearches: string[];
        detailLevels: Record<string, unknown>;
      }>(client, "get_filter_config");
      expect(filterConfig.filters.some((entry) => entry.id === filter.filter.id)).toBe(true);
      expect(filterConfig.recentSearches).toEqual([]);
      expect(filterConfig.detailLevels).toBeDefined();
      const removed = await callTool<{ filters: Array<{ id: string }> }>(client, "delete_filter", {
        id: filter.filter.id,
      });
      expect(removed.filters.some((entry) => entry.id === filter.filter.id)).toBe(false);

      const deleted = await callTool<{ settings: { selectedAccountId: string | null } }>(
        client,
        "delete_account",
        { id: added.account.id },
      );
      expect(deleted.settings.selectedAccountId).toBeNull();
    } finally {
      await client.close();
      await service.dispose();
    }
  });

  test("rolls back failed bind, rotates tokens, restarts on port change, and auto-starts from saved preferences", async () => {
    const { dataDir, downloadsDir, service } = setupApp();
    const port = await getFreePort();
    const token = generateMcpAuthToken();

    const blocker = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("busy"),
    });
    const busyPort = blocker.port!;
    try {
      const blocked = await enableMcp(service, busyPort, token);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.error.code).toBe("mcp_start_failed");
      expect(service.getPreferences().mcp).toMatchObject({ enabled: false, port: 3847 });
      expect(service.getMcpStatus().status).toBe("disabled");
      expect(new PreferencesStore(dataDir).get().mcp.enabled).toBe(false);
    } finally {
      await blocker.stop(true);
    }

    const enabled = await enableMcp(service, port, token);
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    expect(enabled.data.mcpStatus.url).toBe(`http://127.0.0.1:${port}/mcp`);

    // Changing to a port that is already taken keeps the previous listener alive and restores preferences.
    const blockerAgain = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("busy"),
    });
    try {
      const conflict = await service.updatePreferences({
        ...service.getPreferences(),
        mcp: { enabled: true, port: blockerAgain.port!, authToken: generateMcpAuthToken() },
      });
      expect(conflict.ok).toBe(false);
      expect(service.getPreferences().mcp).toMatchObject({ enabled: true, port, authToken: token });
      expect(service.getMcpStatus()).toMatchObject({
        status: "listening",
        port,
        url: `http://127.0.0.1:${port}/mcp`,
      });
      const stillOld = await rawPost(`http://127.0.0.1:${port}/mcp`, authHeaders(token));
      expect(stillOld.status).not.toBe(401);
    } finally {
      await blockerAgain.stop(true);
    }

    // Rotating the token on the same port restarts the listener and rejects the old token.
    const nextToken = generateMcpAuthToken();
    const rotated = await service.updatePreferences({
      ...service.getPreferences(),
      mcp: { enabled: true, port, authToken: nextToken },
    });
    expect(rotated.ok).toBe(true);
    if (rotated.ok) expect(rotated.data.mcpStatus.status).toBe("listening");
    expect((await rawPost(`http://127.0.0.1:${port}/mcp`, authHeaders(token))).status).toBe(401);
    const withNewToken = await connectClient(`http://127.0.0.1:${port}/mcp`, nextToken);
    try {
      const overview = await callTool<{ mcpServer: { status: string } }>(
        withNewToken.client,
        "get_overview",
      );
      expect(overview.mcpServer.status).toBe("listening");
    } finally {
      await withNewToken.client.close();
    }

    // Moving to a new port stops the old endpoint and starts the new one.
    const nextPort = await getFreePort();
    const moved = await service.updatePreferences({
      ...service.getPreferences(),
      mcp: { enabled: true, port: nextPort, authToken: nextToken },
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.data.mcpStatus.url).toBe(`http://127.0.0.1:${nextPort}/mcp`);
    await expect(rawPost(`http://127.0.0.1:${port}/mcp`, authHeaders(nextToken))).rejects.toThrow();
    const onNewPort = await rawPost(`http://127.0.0.1:${nextPort}/mcp`, authHeaders(nextToken));
    expect(onNewPort.status).not.toBe(401);

    // Persisted enabled settings auto-start on the next AppService construction.
    await service.dispose();
    const reloaded = setupApp(dataDir, downloadsDir);
    try {
      expect(reloaded.service.getMcpStatus()).toMatchObject({
        status: "listening",
        port: nextPort,
        url: `http://127.0.0.1:${nextPort}/mcp`,
      });
      const afterReload = await rawPost(`http://127.0.0.1:${nextPort}/mcp`, authHeaders(nextToken));
      expect(afterReload.status).not.toBe(401);

      const disabled = await reloaded.service.updatePreferences({
        ...reloaded.service.getPreferences(),
        mcp: { enabled: false, port: nextPort, authToken: nextToken },
      });
      expect(disabled.ok).toBe(true);
      if (disabled.ok) expect(disabled.data.mcpStatus.status).toBe("disabled");
      await expect(
        rawPost(`http://127.0.0.1:${nextPort}/mcp`, authHeaders(nextToken)),
      ).rejects.toThrow();
    } finally {
      await reloaded.service.dispose();
    }
  });
});

describe("MCP configuration and codec tools", () => {
  test("manages filter profiles, hidden packet types, detail levels, codecs, and custom text exports", async () => {
    const { downloadsDir, service } = setupApp();
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    const enabled = await enableMcp(service, port, token);
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    const { client } = await connectClient(enabled.data.mcpStatus.url!, token);
    try {
      const version = "1.20.4";
      const types = await callTool<{ version: string; types: Array<{ name: string }> }>(
        client,
        "get_packet_types",
        { version },
      );
      expect(types.types.some((type) => type.name === "keep_alive")).toBe(true);

      const hiddenSet = await callTool<{
        hiddenPacketTypes: Record<string, Array<{ name: string }>>;
      }>(client, "set_hidden_packet_types", {
        version,
        entries: [{ name: "keep_alive", state: "play", direction: "incoming", packetId: 0x21 }],
      });
      expect(hiddenSet.hiddenPacketTypes[version]?.[0]?.name).toBe("keep_alive");
      const preset = await callTool<{ hiddenPacketTypes: Record<string, unknown[]> }>(
        client,
        "apply_hidden_preset",
        { version, preset: "movement" },
      );
      expect(preset.hiddenPacketTypes[version]?.length ?? 0).toBeGreaterThan(0);
      const clearedHidden = await callTool<{ hiddenPacketTypes: Record<string, unknown> }>(
        client,
        "clear_hidden_packet_types",
        { versions: [version] },
      );
      expect(clearedHidden.hiddenPacketTypes[version]).toBeUndefined();

      const config = await callTool<{
        detailLevels: Record<string, { incoming: string; outgoing: string }>;
      }>(client, "get_filter_config");
      const detailLevels = {
        ...config.detailLevels,
        play: { incoming: "metadata", outgoing: "full" },
      };
      const updatedLevels = await callTool<{
        detailLevels: { play: { incoming: string; outgoing: string } };
      }>(client, "set_capture_detail_levels", { detailLevels });
      expect(updatedLevels.detailLevels.play).toEqual({ incoming: "metadata", outgoing: "full" });

      const profile = await callTool<{ profile: { id: string; name: string } }>(
        client,
        "create_filter_profile",
        { profile: { name: "MCP profile", description: "Created through MCP" } },
      );
      expect(profile.profile.name).toBe("MCP profile");
      const duplicated = await callTool<{ profile: { id: string; name: string } }>(
        client,
        "duplicate_filter_profile",
        { id: profile.profile.id },
      );
      expect(duplicated.profile.id).not.toBe(profile.profile.id);
      const renamed = await callTool<{ profile: { id: string; name: string } }>(
        client,
        "update_filter_profile",
        { id: duplicated.profile.id, profile: { name: "Renamed profile", description: "Updated" } },
      );
      expect(renamed.profile.name).toBe("Renamed profile");
      const overwritten = await callTool<{ profile: { id: string } }>(
        client,
        "overwrite_filter_profile",
        { id: profile.profile.id },
      );
      expect(overwritten.profile.id).toBe(profile.profile.id);
      const activated = await callTool<{
        activeProfileId: string;
        profiles: Array<{ id: string }>;
      }>(client, "activate_filter_profile", { id: profile.profile.id });
      expect(activated.activeProfileId).toBe(profile.profile.id);
      const afterDelete = await callTool<{ profiles: Array<{ id: string }> }>(
        client,
        "delete_filter_profile",
        { id: duplicated.profile.id },
      );
      expect(afterDelete.profiles.some((entry) => entry.id === duplicated.profile.id)).toBe(false);

      const importedFilters = await callTool<{ imported: number; filters: Array<{ id: string }> }>(
        client,
        "import_filters",
        {
          mode: "merge",
          rules: [
            {
              name: "Imported via MCP",
              description: "Imported",
              query: "packet:keep_alive",
              color: "sky",
              enabled: false,
              actions: { highlight: false, alert: "off", capture: "keep" },
            },
          ],
        },
      );
      expect(importedFilters.imported).toBe(1);
      const filterId = importedFilters.filters.find((entry) => entry.id)!.id;
      const updatedFilter = await callTool<{ filter: { id: string; name: string } }>(
        client,
        "update_filter",
        {
          id: filterId,
          filter: {
            name: "Updated via MCP",
            description: "Updated",
            query: "packet:keep_alive",
            color: "teal",
            enabled: true,
            actions: { highlight: true, alert: "toast", capture: "keep" },
          },
        },
      );
      expect(updatedFilter.filter.name).toBe("Updated via MCP");
      const evaluation = await callTool<{ results: Array<{ id: string }> }>(
        client,
        "evaluate_filters",
      );
      expect(evaluation.results.some((entry) => entry.id === filterId)).toBe(true);
      const savedRecents = await callTool<{ recentSearches: string[] }>(
        client,
        "save_recent_searches",
        { recents: ["packet:keep_alive", 'json:"health"'] },
      );
      expect(savedRecents.recentSearches).toEqual(["packet:keep_alive", 'json:"health"']);

      const initialCodecs = await callTool<{ codecs: Array<{ id: string; source: string }> }>(
        client,
        "list_codecs",
      );
      expect(initialCodecs.codecs.some((codec) => codec.source === "builtin")).toBe(true);
      const importedCodecs = await callTool<{
        imported: number;
        codecs: Array<{ id: string; source: string }>;
      }>(client, "import_codecs", { manifest: CODEC_MANIFEST_EXAMPLE, mode: "merge" });
      expect(importedCodecs.imported).toBe(1);
      expect(importedCodecs.codecs.some((codec) => codec.id === "example:player_status")).toBe(
        true,
      );
      const example = (
        JSON.parse(CODEC_MANIFEST_EXAMPLE) as {
          codecs: Array<Record<string, unknown>>;
        }
      ).codecs[0]!;
      const savedCodec = await callTool<{ codec: { id: string; source: string } }>(
        client,
        "save_codec",
        {
          codec: { ...example, id: "example:mcp_saved", name: "MCP saved codec" },
          originalId: null,
        },
      );
      expect(savedCodec.codec).toMatchObject({ id: "example:mcp_saved", source: "custom" });
      const disabledCodec = await callTool<{ codecs: Array<{ id: string; enabled: boolean }> }>(
        client,
        "set_codec_enabled",
        { id: "example:mcp_saved", enabled: false },
      );
      expect(disabledCodec.codecs.find((codec) => codec.id === "example:mcp_saved")?.enabled).toBe(
        false,
      );
      const removedCodec = await callTool<{ codecs: Array<{ id: string }> }>(
        client,
        "delete_codec",
        { id: "example:mcp_saved" },
      );
      expect(removedCodec.codecs.some((codec) => codec.id === "example:mcp_saved")).toBe(false);

      const exportDir = join(downloadsDir, "mcp-text");
      const textExport = await callTool<{ path: string; sizeBytes: number }>(
        client,
        "export_text_file",
        {
          baseName: "mcp-report",
          extension: "md",
          content: "# MCP report\n",
          directory: exportDir,
        },
      );
      expect(readFileSync(textExport.path, "utf8")).toBe("# MCP report\n");
      expect(textExport.sizeBytes).toBe(13);
    } finally {
      await client.close();
      await service.dispose();
    }
  });
});

describe("MCP scripting tools", () => {
  test("manages scripts, exposes reference resources and prompt, and reads live console logs", async () => {
    const { service, client } = await connectEnabledMcp();
    try {
      const reference = await callTool<{
        events: Array<{ name: string }>;
        api: Array<{ signature: string }>;
        example: string;
        limits: string[];
      }>(client, "get_script_api_reference");
      expect(reference.events.map((event) => event.name)).toContain("packet.incoming");
      expect(reference.api.length).toBeGreaterThan(0);
      expect(reference.api.some((entry) => entry.signature.includes("require("))).toBe(true);
      expect(
        reference.api.some((entry) => entry.signature.includes("cheese.sendToServerUnsafe(")),
      ).toBe(true);
      expect(reference.api.some((entry) => entry.signature.includes("event.modifyUnsafe("))).toBe(
        true,
      );
      expect(reference.example).toContain("cheese.on");
      expect(reference.limits.length).toBeGreaterThan(0);

      const initial = await callTool<{ total: number; scripts: unknown[] }>(client, "list_scripts");
      expect(initial.total).toBe(0);

      const syntax = await client.callTool({
        name: "save_script",
        arguments: { script: { name: "Bad", source: "cheese.on(" } },
      });
      expect(syntax.isError).toBe(true);
      expect(toolText(syntax)).toContain("script_syntax_error");

      const source = [
        'cheese.on("session.start", (event) => console.log("hello", event.version));',
        'cheese.on("packet.incoming", (event) => { if (event.name === "keep_alive") console.log("ka", event.data.keepAliveId); });',
      ].join("\n");
      const saved = await callTool<{
        script: { id: string; name: string; description: string; enabled: boolean; source: string };
        status: { state: string };
      }>(client, "save_script", {
        script: { name: "Chat log", description: "Logs session starts", source },
      });
      expect(saved.script.enabled).toBe(false);
      expect(saved.status.state).toBe("disabled");
      const id = saved.script.id;

      const listed = await callTool<{
        total: number;
        scripts: Array<{ id: string; source?: string; status: { state: string } }>;
      }>(client, "list_scripts");
      expect(listed.total).toBe(1);
      expect(listed.scripts[0]?.id).toBe(id);
      expect(listed.scripts[0]?.source).toBeUndefined();

      const fetched = await callTool<{
        script: { source: string };
        status: { state: string };
        logs: unknown[];
      }>(client, "get_script", { id });
      expect(fetched.script.source).toContain("session.start");

      const updated = await callTool<{
        script: { description: string; enabled: boolean };
        status: { state: string };
      }>(client, "save_script", {
        originalId: id,
        script: { name: "Chat log", source, enabled: true },
      });
      expect(updated.script.description).toBe("Logs session starts");
      expect(updated.script.enabled).toBe(true);
      expect(updated.status.state).toBe("ready");

      // A live session triggers script logs visible through MCP.
      expect(service.addOfflineAccount("McpScriptUser").ok).toBe(true);
      const { client: minecraftClient } = await startBackendProxy({
        service,
        openBackends,
        version: "1.20.4",
      });
      await waitUntil(
        () => service.getScriptsSnapshot().logs.some((entry) => entry.message.startsWith("hello ")),
        4000,
        "MCP script log",
      );
      const logs = await callTool<{
        total: number;
        logs: Array<{ scriptId: string; message: string }>;
      }>(client, "get_script_logs", { scriptId: id, limit: 10 });
      expect(logs.total).toBeGreaterThan(0);
      expect(logs.logs.some((entry) => entry.message.startsWith("hello "))).toBe(true);
      minecraftClient.end();
      await service.stopListening();

      const disabled = await callTool<{
        script: { enabled: boolean; status: { state: string } };
      }>(client, "set_script_enabled", { id, enabled: false });
      expect(disabled.script.enabled).toBe(false);
      expect(disabled.script.status.state).toBe("disabled");

      const cleared = await callTool<{ cleared: boolean }>(client, "clear_script_logs", {
        scriptId: id,
      });
      expect(cleared.cleared).toBe(true);
      const afterClear = await callTool<{ total: number }>(client, "get_script_logs", {
        scriptId: id,
      });
      expect(afterClear.total).toBe(0);

      const scriptResource = await client.readResource({ uri: "cheese://scripts" });
      const scriptBlock = scriptResource.contents[0];
      expect(scriptBlock && "text" in scriptBlock ? scriptBlock.text : "").toContain(id);
      const apiResource = await client.readResource({ uri: "cheese://script-api" });
      const apiBlock = apiResource.contents[0];
      expect(apiBlock && "text" in apiBlock ? apiBlock.text : "").toContain("packet.incoming");
      const prompt = await client.getPrompt({
        name: "write_script",
        arguments: { goal: "Drop keep-alives", name: "No pings" },
      });
      const promptBlock = prompt.messages[0]?.content;
      const promptText = promptBlock?.type === "text" ? promptBlock.text : "";
      expect(promptText).toContain("Drop keep-alives");
      expect(promptText).toContain("save_script");

      const deleted = await callTool<{ deleted: boolean; remaining: number }>(
        client,
        "delete_script",
        {
          id,
        },
      );
      expect(deleted.deleted).toBe(true);
      expect(deleted.remaining).toBe(0);
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);
});

describe("MCP intercept tools", () => {
  test("manages pause rules and resumes or drops paused packets", async () => {
    const { service, client } = await connectEnabledMcp();
    try {
      const initial = await callTool<{
        config: { enabled: boolean; rules: Array<{ id: string; name: string }> };
        queue: Array<{ id: string }>;
        pausedId: string | null;
      }>(client, "get_intercept_snapshot");
      expect(initial.config.enabled).toBe(false);
      expect(initial.config.rules.map((rule) => rule.id)).toEqual(["rule-all"]);
      expect(initial.queue).toEqual([]);
      expect(initial.pausedId).toBeNull();

      const invalid = await client.callTool({
        name: "save_intercept_rule",
        arguments: {
          rule: { name: " ", direction: "both", state: "any", patterns: ["*"] },
        },
      });
      expect(invalid.isError).toBe(true);
      expect(toolText(invalid)).toContain("invalid_intercept_rule");

      const created = await callTool<{
        rule: { id: string; name: string; enabled: boolean; patterns: string[] };
        snapshot: { config: { rules: Array<{ id: string }> } };
      }>(client, "save_intercept_rule", {
        rule: {
          name: "Keep-alives",
          description: "Only incoming keep-alives",
          direction: "incoming",
          state: "play",
          patterns: ["keep_alive"],
        },
      });
      expect(created.rule.id).toStartWith("rule-");
      expect(created.rule.enabled).toBe(true);
      expect(created.rule.patterns).toEqual(["keep_alive"]);
      expect(created.snapshot.config.rules).toHaveLength(2);
      const ruleId = created.rule.id;

      const updated = await callTool<{
        rule: { description: string; enabled: boolean; patterns: string[] };
      }>(client, "save_intercept_rule", {
        originalId: ruleId,
        rule: {
          name: "Keep-alives",
          direction: "incoming",
          state: "play",
          patterns: "keep_alive",
        },
      });
      expect(updated.rule.description).toBe("Only incoming keep-alives");
      expect(updated.rule.enabled).toBe(true);
      expect(updated.rule.patterns).toEqual(["keep_alive"]);

      const defaultOff = await callTool<{ rule: { enabled: boolean } }>(
        client,
        "set_intercept_rule_enabled",
        { id: "rule-all", enabled: false },
      );
      expect(defaultOff.rule.enabled).toBe(false);
      const toggledOff = await callTool<{ rule: { enabled: boolean } }>(
        client,
        "set_intercept_rule_enabled",
        { id: ruleId, enabled: false },
      );
      expect(toggledOff.rule.enabled).toBe(false);
      const toggledOn = await callTool<{ rule: { enabled: boolean } }>(
        client,
        "set_intercept_rule_enabled",
        { id: ruleId, enabled: true },
      );
      expect(toggledOn.rule.enabled).toBe(true);

      expect(service.addOfflineAccount("McpInterceptUser").ok).toBe(true);
      const { client: minecraftClient, serverClient } = await startBackendProxy({
        service,
        openBackends,
        version: "1.20.4",
      });
      const received: string[] = [];
      minecraftClient.on("keep_alive", (data: { keepAliveId: unknown }) => {
        received.push(`ka:${String(data.keepAliveId)}`);
      });
      minecraftClient.on("update_time", (data: { time: unknown }) => {
        received.push(`time:${String(data.time)}`);
      });
      const remote = serverClient as unknown as { write(name: string, data: unknown): void };

      try {
        const switchedOn = await callTool<{ snapshot: { config: { enabled: boolean } } }>(
          client,
          "set_intercept_enabled",
          { enabled: true },
        );
        expect(switchedOn.snapshot.config.enabled).toBe(true);

        remote.write("keep_alive", { keepAliveId: 101n });
        await waitUntil(
          () => service.getInterceptSnapshot().pausedId !== null,
          4000,
          "MCP intercept paused",
        );
        const pausedSnapshot = await callTool<{
          pausedId: string;
          queue: Array<{ id: string; name: string; status: string }>;
        }>(client, "get_intercept_snapshot");
        const firstId = pausedSnapshot.pausedId;
        expect(pausedSnapshot.queue.map((item) => [item.name, item.status])).toEqual([
          ["keep_alive", "paused"],
        ]);

        remote.write("update_time", { age: 5n, time: 100n });
        remote.write("keep_alive", { keepAliveId: 102n });
        await waitUntil(
          () => service.getInterceptSnapshot().queue.length === 3,
          4000,
          "MCP intercept queue filled",
        );
        const queuedSnapshot = await callTool<{
          queue: Array<{ id: string; name: string; status: string }>;
        }>(client, "get_intercept_snapshot");
        expect(queuedSnapshot.queue.map((item) => [item.name, item.status])).toEqual([
          ["keep_alive", "paused"],
          ["update_time", "queued"],
          ["keep_alive", "queued"],
        ]);
        const queuedId = queuedSnapshot.queue[1]!.id;

        const pausedPacket = await callTool<{
          packet: { id: string; name: string; json: string; rawHex: string };
        }>(client, "get_intercept_packet", { id: firstId });
        expect(pausedPacket.packet.name).toBe("keep_alive");
        expect(pausedPacket.packet.json).toContain('"v": "101"');
        expect(pausedPacket.packet.rawHex.length).toBeGreaterThan(0);

        const queuedFetch = await client.callTool({
          name: "get_intercept_packet",
          arguments: { id: queuedId },
        });
        expect(queuedFetch.isError).toBe(true);

        const resourceWhilePaused = await client.readResource({ uri: "cheese://intercept" });
        const pausedResourceBlock = resourceWhilePaused.contents[0];
        const pausedResource = JSON.parse(
          pausedResourceBlock && "text" in pausedResourceBlock ? pausedResourceBlock.text : "{}",
        ) as { pausedPacket: { json: string } | null };
        expect(pausedResource.pausedPacket?.json).toContain('"v": "101"');

        const invalidEdit = await client.callTool({
          name: "resume_intercept_packet",
          arguments: { id: firstId, dataJson: '{"wrong":true}' },
        });
        expect(invalidEdit.isError).toBe(true);
        expect(toolText(invalidEdit)).toContain("invalid_packet_syntax");
        expect(service.getInterceptSnapshot().pausedId).toBe(firstId);

        const resumed = await callTool<{
          resumed: boolean;
          edited: boolean;
          validated: boolean;
          id: string;
          snapshot: { pausedId: string | null; queue: Array<{ id: string; status: string }> };
        }>(client, "resume_intercept_packet", {
          id: firstId,
          dataJson: '{"keepAliveId":"202"}',
        });
        expect(resumed).toMatchObject({
          resumed: true,
          edited: true,
          validated: true,
          id: firstId,
        });
        await waitUntil(
          () => received.includes("ka:202") && received.includes("time:100"),
          4000,
          "MCP resumed packet delivered",
        );
        expect(received).not.toContain("ka:101");
        expect(received).not.toContain("ka:102");

        await waitUntil(
          () => {
            const pausedId = service.getInterceptSnapshot().pausedId;
            return pausedId !== null && pausedId !== firstId;
          },
          4000,
          "MCP next paused packet",
        );
        const nextSnapshot = await callTool<{
          pausedId: string | null;
          queue: Array<{ id: string; name: string; status: string }>;
        }>(client, "get_intercept_snapshot");
        expect(nextSnapshot.pausedId).not.toBeNull();
        expect(nextSnapshot.queue.map((item) => [item.name, item.status])).toEqual([
          ["keep_alive", "paused"],
        ]);
        const secondId = nextSnapshot.pausedId!;
        const secondPacket = await callTool<{ packet: { json: string } }>(
          client,
          "get_intercept_packet",
          { id: secondId },
        );
        expect(secondPacket.packet.json).toContain('"v": "102"');

        const unsafeResumed = await callTool<{
          resumed: boolean;
          edited: boolean;
          validated: boolean;
          unsafe: boolean;
          id: string;
          snapshot: { queue: unknown[]; pausedId: string | null };
        }>(client, "resume_intercept_packet", {
          id: secondId,
          dataJson: '{"keepAliveId":"103","extra":true}',
          unsafe: true,
        });
        expect(unsafeResumed).toMatchObject({
          resumed: true,
          edited: true,
          validated: false,
          unsafe: true,
          id: secondId,
        });
        await waitUntil(() => received.includes("ka:103"), 4000, "MCP unsafe resumed packet");
        expect(
          service
            .getAllStoredPackets()
            .some(
              (packet) =>
                packet.direction === "incoming" &&
                packet.name === "keep_alive" &&
                packet.provenance.kind === "proxy_rewritten" &&
                packet.provenance.reason === "intercept_rewritten" &&
                (packet.data as { extra?: boolean }).extra === true,
            ),
        ).toBe(true);

        remote.write("keep_alive", { keepAliveId: 104n });
        await waitUntil(
          () => service.getInterceptSnapshot().pausedId !== null,
          4000,
          "MCP third paused packet",
        );
        const thirdId = service.getInterceptSnapshot().pausedId!;
        expect(thirdId).not.toBe(secondId);
        const dropped = await callTool<{
          dropped: boolean;
          id: string;
          snapshot: { queue: unknown[]; pausedId: string | null };
        }>(client, "drop_intercept_packet", { id: thirdId });
        expect(dropped).toMatchObject({ dropped: true, id: thirdId });
        expect(dropped.snapshot.queue).toEqual([]);
        expect(dropped.snapshot.pausedId).toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(received).not.toContain("ka:104");

        const deleted = await callTool<{ deleted: boolean; remaining: number }>(
          client,
          "delete_intercept_rule",
          { id: ruleId },
        );
        expect(deleted).toMatchObject({ deleted: true, remaining: 1 });
        const switchedOff = await callTool<{ snapshot: { config: { enabled: boolean } } }>(
          client,
          "set_intercept_enabled",
          { enabled: false },
        );
        expect(switchedOff.snapshot.config.enabled).toBe(false);
      } finally {
        minecraftClient.end();
        await service.stopListening();
      }
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);
});

describe("MCP search, inspection, and export tools", () => {
  test("searches captured packets, inspects them, and exports everything", async () => {
    const { downloadsDir, service } = setupApp();
    const port = await getFreePort();
    const token = generateMcpAuthToken();
    expect(service.addOfflineAccount("CaptureTester").ok).toBe(true);
    const enabled = await enableMcp(service, port, token);
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    const url = enabled.data.mcpStatus.url!;

    const { client: minecraftClient, serverClient } = await startBackendProxy({
      service,
      openBackends,
      version: "1.20.4",
    });
    const remote = serverClient as unknown as { write(name: string, data: unknown): void };
    remote.write("keep_alive", { keepAliveId: 4321n });
    await waitForCapture(service, (name) => name === "keep_alive");
    minecraftClient.end();
    await service.stopListening();

    const { client } = await connectClient(url, token);
    try {
      const search = await callTool<{
        query: string;
        total: number;
        matches: Array<{
          id: number;
          views: string[];
          counts: Record<string, number>;
          packet: { id: number; name: string };
        }>;
      }>(client, "search_packets", { query: "packet:keep_alive" });
      expect(search.query).toBe("packet:keep_alive");
      expect(search.total).toBeGreaterThan(0);
      expect(search.matches[0]?.packet.name).toBe("keep_alive");
      const packetId = search.matches[0]!.id;

      const listed = await callTool<{
        total: number;
        packets: Array<{ id: number; name: string }>;
      }>(client, "list_packets", { name: "keep_*", limit: 10 });
      expect(listed.packets.some((packet) => packet.id === packetId)).toBe(true);
      expect(listed.packets.every((packet) => packet.name === "keep_alive")).toBe(true);

      const contentSearch = await callTool<{
        matches: Array<{ id: number; counts: Record<string, number> }>;
      }>(client, "search_packets", { query: 'json:"keepAliveId"' });
      expect(contentSearch.matches.some((match) => match.id === packetId)).toBe(true);

      const matches = await callTool<{ id: number; counts: Record<string, number> }>(
        client,
        "get_packet_matches",
        { id: packetId, query: 'json:"keepAliveId"' },
      );
      expect(matches.id).toBe(packetId);
      expect(matches.counts.json).toBeGreaterThan(0);

      const packet = await callTool<{
        detail: { name: string; metadataOnly?: boolean; validation?: { validity: string } };
        decoded: Record<string, unknown>;
        hex: { rawHex: string; byteLength: number };
        fieldMap: { header: unknown; spans: unknown[] };
        wiki: { url: string };
        warnings: string[];
      }>(client, "get_packet", {
        id: packetId,
        includeJson: true,
        includeHex: true,
        includeFieldMap: true,
        includeWiki: true,
      });
      expect(packet.detail.name).toBe("keep_alive");
      expect(packet.detail.metadataOnly).not.toBe(true);
      expect(packet.decoded).toBeObject();
      expect(packet.hex.byteLength).toBeGreaterThan(0);
      expect(packet.hex.rawHex.length).toBe(packet.hex.byteLength * 2);
      expect(packet.fieldMap.spans.length).toBeGreaterThan(0);
      expect(packet.wiki.url).toContain("minecraft.wiki");
      expect(packet.warnings).toEqual([]);

      const fullJson = await callTool<{ id: number; data: Record<string, unknown> }>(
        client,
        "get_packet_json",
        { id: packetId },
      );
      expect(fullJson.data).toEqual(packet.decoded);
      const hex = await callTool<{ rawHex: string }>(client, "get_packet_hex", { id: packetId });
      expect(hex.rawHex).toBe(packet.hex.rawHex);
      const fieldMap = await callTool<{ fieldMap: { spans: unknown[] } }>(
        client,
        "get_packet_field_map",
        { id: packetId },
      );
      expect(fieldMap.fieldMap.spans.length).toBe(packet.fieldMap.spans.length);
      const detail = await callTool<{ name: string; preview: { json: string } }>(
        client,
        "get_packet_detail",
        { id: packetId },
      );
      expect(detail.name).toBe("keep_alive");
      const previews = await callTool<{ previews: Array<{ id: number; dataPreview: string }> }>(
        client,
        "get_packet_previews",
        { ids: [packetId] },
      );
      expect(previews.previews[0]?.id).toBe(packetId);
      expect(previews.previews[0]?.dataPreview.length).toBeGreaterThan(0);
      const wiki = await callTool<{ url: string }>(client, "get_packet_wiki", { id: packetId });
      expect(wiki.url).toBe(packet.wiki.url);

      const stats = await callTool<{
        scope: { packets: number };
        stats: { totalPackets: number; versions: string[] };
        report: string;
      }>(client, "get_stats", { includeReport: true });
      expect(stats.stats.totalPackets).toBeGreaterThan(0);
      expect(stats.stats.versions.length).toBeGreaterThan(0);
      expect(stats.scope.packets).toBe(stats.stats.totalPackets);
      expect(stats.report).toContain("# Cheese traffic stats");

      const exportDir = join(downloadsDir, "mcp-exports");
      const packetsJsonl = await callTool<{
        path: string;
        packetCount: number;
        format: string;
      }>(client, "export_packets", { format: "jsonl", directory: exportDir });
      expect(packetsJsonl.format).toBe("jsonl");
      expect(packetsJsonl.packetCount).toBeGreaterThan(0);
      expect(existsSync(packetsJsonl.path)).toBe(true);
      const lines = readFileSync(packetsJsonl.path, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const exportedKeepAlive = lines.find((line) => line.name === "keep_alive");
      expect(exportedKeepAlive?.rawHex).toBeString();
      expect(exportedKeepAlive?.decoded).toBeObject();

      const packetsJson = await callTool<{ path: string; format: string }>(
        client,
        "export_packets",
        { format: "json", query: "packet:keep_alive", directory: exportDir },
      );
      const parsedJson = JSON.parse(readFileSync(packetsJson.path, "utf8")) as {
        format: string;
        packetCount: number;
        packets: Array<{ name: string }>;
      };
      expect(parsedJson.format).toBe("cheese-packets@1");
      expect(parsedJson.packetCount).toBeGreaterThan(0);
      expect(parsedJson.packets.every((entry) => entry.name === "keep_alive")).toBe(true);

      const packetsCsv = await callTool<{ path: string; format: string }>(
        client,
        "export_packets",
        { format: "csv", directory: exportDir },
      );
      expect(readFileSync(packetsCsv.path, "utf8")).toContain("keep_alive");

      const statsExport = await callTool<{ path: string; format: string }>(client, "export_stats", {
        format: "md",
        directory: exportDir,
      });
      expect(readFileSync(statsExport.path, "utf8")).toContain("# Cheese traffic stats");

      const filtersExport = await callTool<{ path: string; filterCount: number }>(
        client,
        "export_filters",
        { directory: exportDir },
      );
      expect(JSON.parse(readFileSync(filtersExport.path, "utf8")).format).toBe("cheese-filters@1");
      const codecsExport = await callTool<{ path: string; codecCount: number }>(
        client,
        "export_codecs",
        { directory: exportDir },
      );
      expect(JSON.parse(readFileSync(codecsExport.path, "utf8")).format).toBe("cheese-codecs@1");

      const cheeseExport = await callTool<{ path: string; format: string; packetCount: number }>(
        client,
        "export_capture",
        { format: "cheese", directory: exportDir },
      );
      expect(cheeseExport.format).toBe("cheese");
      expect(cheeseExport.packetCount).toBeGreaterThan(0);
      expect(existsSync(cheeseExport.path)).toBe(true);
      const replayExport = await callTool<{ path: string; format: string }>(
        client,
        "export_capture",
        { format: "mcpr", directory: exportDir },
      );
      expect(replayExport.format).toBe("mcpr");
      expect(existsSync(replayExport.path)).toBe(true);

      const savedPacket = await callTool<{ path: string }>(client, "save_packet", {
        id: packetId,
        directory: exportDir,
      });
      expect(JSON.parse(readFileSync(savedPacket.path, "utf8")).format).toBe("cheese-packet@1");

      const everything = await callTool<{
        format: string;
        directory: string;
        manifestPath: string;
        packetCount: number;
        replayCount: number;
        files: Array<{ path: string; bytes: number }>;
        warnings: string[];
      }>(client, "export_everything", { directory: exportDir, includeLogs: true });
      expect(everything.format).toBe("cheese-everything@1");
      expect(everything.packetCount).toBeGreaterThan(0);
      expect(everything.replayCount).toBeGreaterThan(0);
      expect(everything.warnings).toEqual([]);
      expect(existsSync(everything.manifestPath)).toBe(true);
      const filePaths = everything.files.map((file) => file.path);
      for (const expectedPath of [
        "manifest.json",
        "packets.jsonl",
        "stats.json",
        "stats.md",
        "filters.json",
        "filter-config.json",
        "codecs.json",
        "scripts.json",
        "settings.json",
        "preferences.json",
        "accounts.json",
        "catalog.json",
        "packet-types.json",
      ]) {
        expect(filePaths).toContain(expectedPath);
        expect(existsSync(join(everything.directory, expectedPath))).toBe(true);
      }
      expect(filePaths.some((path) => path.endsWith(".cheese"))).toBe(true);
      expect(filePaths.some((path) => path.startsWith("replays/") && path.endsWith(".mcpr"))).toBe(
        true,
      );
      const manifest = JSON.parse(readFileSync(everything.manifestPath, "utf8")) as {
        format: string;
        packetCount: number;
        files: Array<{ path: string; bytes: number }>;
      };
      expect(manifest.format).toBe("cheese-everything@1");
      expect(manifest.packetCount).toBeGreaterThan(0);
      const payloadFiles = everything.files.filter((file) => file.path !== "manifest.json");
      expect(manifest.files).toEqual(payloadFiles);
      for (const file of everything.files) {
        expect(statSync(join(everything.directory, file.path)).size).toBe(file.bytes);
      }
      const exportedPreferences = JSON.parse(
        readFileSync(join(everything.directory, "preferences.json"), "utf8"),
      ) as { mcp: { authToken: string; enabled: boolean; port: number } };
      expect(exportedPreferences.mcp.authToken).toBe("");
      expect(exportedPreferences.mcp.enabled).toBe(true);
      const exportedAccounts = JSON.parse(
        readFileSync(join(everything.directory, "accounts.json"), "utf8"),
      ) as Array<Record<string, unknown>>;
      expect(exportedAccounts.length).toBeGreaterThan(0);
      expect(exportedAccounts.every((account) => !("authKey" in account))).toBe(true);
      const bundleDirs = readdirSync(exportDir).filter((name) =>
        name.startsWith("cheese-everything-"),
      );
      expect(bundleDirs).toHaveLength(1);

      const cleared = await callTool<{ cleared: number }>(client, "clear_packets");
      expect(cleared.cleared).toBeGreaterThan(0);
      const afterClear = await callTool<{ capture: { packets: number } }>(client, "get_overview");
      expect(afterClear.capture.packets).toBe(0);
    } finally {
      await client.close();
      await service.dispose();
    }
  }, 30_000);
});
