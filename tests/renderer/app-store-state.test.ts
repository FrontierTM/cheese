import { describe, expect, test } from "bun:test";
import { createEmptyBotServiceSnapshot } from "@shared/contracts/bots";
import type { Account, Bootstrap, ConnectionSettings } from "@shared/contracts/models";
import { DEFAULT_WIKI_URL } from "@shared/contracts/models";
import { createDefaultCaptureDetailLevels } from "@shared/filters/captureDetail";
import { createEmptyInterceptSnapshot } from "@shared/intercept";
import { createDefaultMcpUsage } from "@shared/mcp/usage";
import { emptyScriptsSnapshot } from "@shared/scripts";
import { createDefaultLogSettings } from "@shared/settings/logging";
import { createDefaultMcpStatus, DEFAULT_MCP_SETTINGS } from "@shared/settings/mcp";
import {
  buildBootstrapState,
  createInitialAppState,
  normalizePreferences,
} from "@/renderer/store/appStoreState";

const ACCOUNTS: Account[] = [
  {
    id: "acc-1",
    mode: "offline",
    username: "Tester",
    uuid: "00000000-0000-0000-0000-000000000001",
    createdAt: 1,
  },
];

const SETTINGS: ConnectionSettings = {
  targetHost: "play.example",
  targetPort: 25565,
  version: "1.20.4",
  listenHost: "127.0.0.1",
  listenPort: 25565,
  spoofHost: "",
  spoofUuid: "",
  forgeFml: "",
  selectedAccountId: "acc-1",
};

function bootstrap(overrides: Partial<Bootstrap> = {}): Bootstrap {
  return {
    catalog: { versions: ["1.20.4"], defaultVersion: "1.20.4" },
    accounts: ACCOUNTS,
    settings: SETTINGS,
    preferences: {
      transferRedirects: "ask",
      chatSigning: "auto",
      logging: createDefaultLogSettings(),
      ui: { scale: 1, monitorListWidth: null },
      mcp: { enabled: false, port: 3847, authToken: "" },
    },
    logStatus: { resolvedDirectory: "", filePath: null, lastError: null },
    mcpStatus: createDefaultMcpStatus(),
    mcpUsage: createDefaultMcpUsage(),
    bots: createEmptyBotServiceSnapshot(),
    proxy: { status: "stopped", sessionActive: false },
    packets: [],
    captureGeneration: 0,
    wikiUrl: "",
    filters: [],
    recentSearches: [],
    hiddenPacketTypes: {},
    detailLevels: createDefaultCaptureDetailLevels(),
    profiles: [],
    activeProfileId: null,
    codecs: [],
    scripts: emptyScriptsSnapshot(),
    intercept: createEmptyInterceptSnapshot(),
    ...overrides,
  };
}

describe("app store state helpers", () => {
  test("initial state matches the documented defaults", () => {
    const state = createInitialAppState();
    expect(state.bootStatus).toBe("loading");
    expect(state.view).toBe("home");
    expect(state.monitorView).toBe("packets");
    expect(state.selectedPacketId).toBeNull();
    expect(state.selectedInterceptId).toBeNull();
    expect(state.proxy).toEqual({ status: "stopped", sessionActive: false });
    expect(state.captureGeneration).toBe(0);
    expect(state.preferences.transferRedirects).toBe("ask");
    expect(state.preferences.chatSigning).toBe("auto");
    expect(state.preferences.logging).toEqual(createDefaultLogSettings());
    expect(state.preferences.ui).toEqual({ scale: 1, monitorListWidth: null });
    expect(state.preferences.mcp).toEqual(DEFAULT_MCP_SETTINGS);
    expect(state.mcpStatus).toEqual(createDefaultMcpStatus());
    expect(state.mcpUsage).toEqual(createDefaultMcpUsage());
    expect(state.bots).toEqual(createEmptyBotServiceSnapshot());
    expect(state.contentSearch.status).toBe("idle");
    expect(state.packetMatches.status).toBe("idle");
  });

  test("normalizePreferences falls back per field and sanitizes nested settings", () => {
    expect(normalizePreferences(undefined)).toEqual({
      transferRedirects: "ask",
      chatSigning: "auto",
      logging: createDefaultLogSettings(),
      ui: { scale: 1, monitorListWidth: null },
      mcp: { enabled: false, port: 3847, authToken: "" },
    });

    const token = "a".repeat(48);
    expect(
      normalizePreferences({
        transferRedirects: "bogus",
        chatSigning: "off",
        logging: {
          fileEnabled: true,
          directory: "  logs  ",
          format: "jsonl",
          includeDecoded: true,
          maxFileSizeMb: 32,
        },
        ui: { scale: 0.9, monitorListWidth: 5_000 },
        mcp: { enabled: true, port: 4123, authToken: token },
      }),
    ).toEqual({
      transferRedirects: "ask",
      chatSigning: "off",
      logging: {
        fileEnabled: true,
        directory: "logs",
        format: "jsonl",
        includeDecoded: true,
        maxFileSizeMb: 32,
      },
      ui: { scale: 0.9, monitorListWidth: 720 },
      mcp: { enabled: true, port: 4123, authToken: token },
    });
    expect(
      normalizePreferences({
        mcp: { enabled: true, port: 80, authToken: "too-short" },
      }).mcp,
    ).toEqual({ enabled: false, port: 3847, authToken: "" });
  });

  test("buildBootstrapState normalizes settings, profile, wiki and view state", () => {
    const proxy = { status: "listening" as const, sessionActive: true };
    const state = buildBootstrapState(
      bootstrap({
        catalog: { versions: ["1.20.4", "1.21"], defaultVersion: "1.21" },
        settings: {
          ...SETTINGS,
          version: "9.9.9",
          selectedAccountId: "missing-account",
        },
        preferences: {
          transferRedirects: "deny",
          chatSigning: "off",
          logging: createDefaultLogSettings(),
          ui: { scale: 1.25, monitorListWidth: 480 },
          mcp: { enabled: true, port: 4123, authToken: "b".repeat(48) },
        },
        mcpStatus: {
          status: "listening",
          host: "127.0.0.1",
          port: 4123,
          url: "http://127.0.0.1:4123/mcp",
          lastError: null,
          startedAt: 1,
        },
        proxy,
        captureGeneration: 4,
        wikiUrl: "   ",
        activeProfileId: "missing-profile",
        recentSearches: ["stone"],
      }),
    );

    expect(state.bootStatus).toBe("ready");
    expect(state.bootError).toBeNull();
    expect(state.view).toBe("monitor");
    expect(state.monitorView).toBe("packets");
    expect(state.proxy).toEqual(proxy);
    expect(state.captureGeneration).toBe(4);
    expect(state.settings.version).toBe("1.21");
    expect(state.settings.selectedAccountId).toBeNull();
    expect(state.preferences.ui).toEqual({ scale: 1.25, monitorListWidth: 480 });
    expect(state.preferences.mcp).toEqual({
      enabled: true,
      port: 4123,
      authToken: "b".repeat(48),
    });
    expect(state.mcpStatus).toEqual({
      status: "listening",
      host: "127.0.0.1",
      port: 4123,
      url: "http://127.0.0.1:4123/mcp",
      lastError: null,
      startedAt: 1,
    });
    expect(state.wikiUrl).toBe(DEFAULT_WIKI_URL);
    expect(state.activeProfileId).toBeNull();
    expect(state.recentSearches).toEqual(["stone"]);
    expect(state.appliedSearchQuery).toBe("");
    expect(state.contentSearch.status).toBe("idle");
    expect(state.packetMatches.status).toBe("idle");
    expect(state.settingsSync).toEqual({ status: "idle" });
    expect(state.microsoftAuthEvent).toBeNull();
    expect(state.addAccountOpen).toBe(false);
  });

  test("buildBootstrapState carries live MCP usage and bot snapshots", () => {
    const state = buildBootstrapState(
      bootstrap({
        mcpUsage: {
          ...createDefaultMcpUsage(),
          requests: 7,
          calls: 2,
          activeCalls: 1,
          recent: [
            {
              id: 2,
              kind: "tool",
              name: "get_overview",
              status: "running",
              startedAt: 100,
              completedAt: null,
              durationMs: null,
              error: null,
            },
          ],
        },
      }),
    );
    expect(state.mcpUsage.requests).toBe(7);
    expect(state.mcpUsage.activeCalls).toBe(1);
    expect(state.mcpUsage.recent[0]?.name).toBe("get_overview");
    expect(state.bots).toEqual(createEmptyBotServiceSnapshot());
  });

  test("buildBootstrapState keeps the home view for a stopped proxy and custom wiki url", () => {
    const state = buildBootstrapState(
      bootstrap({
        proxy: { status: "stopped", sessionActive: false },
        wikiUrl: "https://wiki.example/",
      }),
    );

    expect(state.view).toBe("home");
    expect(state.wikiUrl).toBe("https://wiki.example/");
    expect(state.captureGeneration).toBe(0);
  });
});
