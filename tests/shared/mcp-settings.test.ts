import { describe, expect, test } from "bun:test";
import {
  buildMcpClientConfig,
  createDefaultMcpSettings,
  createDefaultMcpStatus,
  DEFAULT_MCP_PORT,
  generateMcpAuthToken,
  isValidMcpAuthToken,
  isValidMcpPort,
  mcpEndpointUrl,
  readMcpSettingsInput,
  sanitizeMcpSettings,
  sanitizeMcpStatus,
  validateMcpSettings,
} from "@shared/settings/mcp";

describe("MCP settings helpers", () => {
  test("defaults are disabled on loopback with a generated bearer token", () => {
    const settings = createDefaultMcpSettings();
    expect(settings.enabled).toBe(false);
    expect(settings.port).toBe(DEFAULT_MCP_PORT);
    expect(isValidMcpAuthToken(settings.authToken)).toBe(true);
    expect(settings.authToken.length).toBeGreaterThanOrEqual(32);
    expect(settings.authToken).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(createDefaultMcpSettings().authToken).not.toBe(settings.authToken);
    expect(mcpEndpointUrl(settings.port)).toBe(`http://127.0.0.1:${settings.port}/mcp`);
    expect(createDefaultMcpStatus()).toEqual({
      status: "disabled",
      host: "127.0.0.1",
      port: null,
      url: null,
      lastError: null,
    });
  });

  test("sanitizes persisted values field by field", () => {
    const token = generateMcpAuthToken();
    expect(sanitizeMcpSettings(null)).toEqual({ enabled: false, port: 3847, authToken: "" });
    expect(sanitizeMcpSettings({ enabled: true, port: 4000, authToken: token })).toEqual({
      enabled: true,
      port: 4000,
      authToken: token,
    });
    expect(sanitizeMcpSettings({ enabled: true, port: 80, authToken: "short" })).toEqual({
      enabled: false,
      port: 3847,
      authToken: "",
    });
    expect(sanitizeMcpSettings({ enabled: true, port: 4000.5, authToken: token })).toEqual({
      enabled: true,
      port: 3847,
      authToken: token,
    });
    expect(sanitizeMcpSettings({ enabled: "yes", port: 5000, authToken: token })).toEqual({
      enabled: false,
      port: 5000,
      authToken: token,
    });
  });

  test("strictly validates RPC MCP settings", () => {
    const token = generateMcpAuthToken();
    expect(isValidMcpPort(3847)).toBe(true);
    expect(isValidMcpPort(80)).toBe(false);
    expect(isValidMcpPort(70_000)).toBe(false);

    expect(readMcpSettingsInput({ enabled: true, port: 3847, authToken: `  ${token}  ` })).toEqual({
      ok: true,
      settings: { enabled: true, port: 3847, authToken: token },
    });
    expect(readMcpSettingsInput({ enabled: false, port: 3847, authToken: "" }).ok).toBe(true);
    expect(readMcpSettingsInput({ enabled: true, port: 3847, authToken: "" })).toEqual({
      ok: false,
      message: "Generate an auth token before enabling the MCP server.",
    });
    expect(readMcpSettingsInput({ enabled: false, port: 80, authToken: token }).ok).toBe(false);
    expect(readMcpSettingsInput({ enabled: false, port: 3847, authToken: "bad token" }).ok).toBe(
      false,
    );
    expect(readMcpSettingsInput(null).ok).toBe(false);
    expect(
      validateMcpSettings({ enabled: false, port: 3847, authToken: "bad token" }).authToken,
    ).toContain("URL-safe");
  });

  test("sanitizes runtime status and builds client config", () => {
    expect(
      sanitizeMcpStatus({
        status: "listening",
        host: "127.0.0.1",
        port: 4000,
        url: "http://127.0.0.1:4000/mcp",
        lastError: null,
        startedAt: 123,
      }),
    ).toEqual({
      status: "listening",
      host: "127.0.0.1",
      port: 4000,
      url: "http://127.0.0.1:4000/mcp",
      lastError: null,
      startedAt: 123,
    });
    expect(sanitizeMcpStatus({ status: "listening", port: 80, url: "http://x" })).toEqual({
      status: "listening",
      host: "127.0.0.1",
      port: null,
      url: "http://x",
      lastError: null,
    });
    expect(sanitizeMcpStatus({ status: "weird", lastError: "" })).toEqual({
      status: "disabled",
      host: "127.0.0.1",
      port: null,
      url: null,
      lastError: null,
    });
    expect(buildMcpClientConfig("http://127.0.0.1:3847/mcp", "token")).toEqual({
      mcpServers: {
        cheese: {
          type: "http",
          url: "http://127.0.0.1:3847/mcp",
          headers: { Authorization: "Bearer token" },
        },
      },
    });
  });
});
