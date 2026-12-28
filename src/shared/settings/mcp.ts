import { isRecord } from "@shared/validation/guards";

export const MCP_HOST = "127.0.0.1";
export const MCP_PATH = "/mcp";
export const DEFAULT_MCP_PORT = 3847;
export const MIN_MCP_PORT = 1024;
export const MAX_MCP_PORT = 65535;
export const MIN_MCP_AUTH_TOKEN_LENGTH = 32;
export const MAX_MCP_AUTH_TOKEN_LENGTH = 128;

const MCP_AUTH_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Settings for the embedded local MCP server, persisted in `preferences.json`. */
export interface McpSettings {
  enabled: boolean;
  /** Loopback port used for Streamable HTTP (`http://127.0.0.1:<port>/mcp`). */
  port: number;
  /** Bearer token required on every MCP request. */
  authToken: string;
}

/** Runtime MCP listener status returned from main alongside preferences. */
export interface McpStatus {
  status: "disabled" | "listening" | "error";
  host: string;
  /** Bound port while listening, configured port on error, null when disabled. */
  port: number | null;
  url: string | null;
  lastError: string | null;
  startedAt?: number;
}

export const DEFAULT_MCP_SETTINGS: Readonly<McpSettings> = {
  enabled: false,
  port: DEFAULT_MCP_PORT,
  authToken: "",
};

export function isValidMcpPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_MCP_PORT &&
    value <= MAX_MCP_PORT
  );
}

export function isValidMcpAuthToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= MIN_MCP_AUTH_TOKEN_LENGTH &&
    value.length <= MAX_MCP_AUTH_TOKEN_LENGTH &&
    MCP_AUTH_TOKEN_PATTERN.test(value)
  );
}

/** Generate a 256-bit-class URL-safe bearer token for the local MCP server. */
export function generateMcpAuthToken(byteLength = 36): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function mcpEndpointUrl(port: number): string {
  //noinspection HttpUrlsUsage
  return `http://${MCP_HOST}:${port}${MCP_PATH}`;
}

export function createDefaultMcpSettings(authToken = generateMcpAuthToken()): McpSettings {
  return {
    enabled: false,
    port: DEFAULT_MCP_PORT,
    authToken: isValidMcpAuthToken(authToken) ? authToken : generateMcpAuthToken(),
  };
}

/** Sanitize persisted or untrusted MCP settings with safe defaults. */
export function sanitizeMcpSettings(value: unknown): McpSettings {
  if (!isRecord(value)) {
    return { ...DEFAULT_MCP_SETTINGS };
  }
  const port = isValidMcpPort(value.port) ? value.port : DEFAULT_MCP_PORT;
  const authToken = isValidMcpAuthToken(value.authToken) ? value.authToken : "";
  return {
    enabled: value.enabled === true && authToken.length > 0,
    port,
    authToken,
  };
}

export interface McpSettingsFieldErrors {
  port?: string;
  authToken?: string;
}

export function validateMcpSettings(settings: McpSettings): McpSettingsFieldErrors {
  const errors: McpSettingsFieldErrors = {};
  if (!isValidMcpPort(settings.port)) {
    errors.port = `Keep the MCP port between ${MIN_MCP_PORT} and ${MAX_MCP_PORT}.`;
  }
  const token = settings.authToken.trim();
  if (settings.enabled && !token) {
    errors.authToken = "Generate an auth token before enabling the MCP server.";
  } else if (token && (!isValidMcpAuthToken(token) || token !== settings.authToken)) {
    errors.authToken = `Use ${MIN_MCP_AUTH_TOKEN_LENGTH}–${MAX_MCP_AUTH_TOKEN_LENGTH} URL-safe characters (letters, numbers, - or _) for the MCP auth token.`;
  }
  return errors;
}

export type ReadMcpSettingsResult =
  { ok: true; settings: McpSettings } | { ok: false; message: string };

/** Strictly validate an RPC MCP-settings payload. */
export function readMcpSettingsInput(value: unknown): ReadMcpSettingsResult {
  if (!isRecord(value)) {
    return { ok: false, message: "MCP settings are malformed." };
  }
  const { enabled, port, authToken } = value;
  if (typeof enabled !== "boolean" || typeof port !== "number" || typeof authToken !== "string") {
    return { ok: false, message: "MCP settings are malformed." };
  }
  const settings: McpSettings = {
    enabled,
    port,
    authToken: authToken.trim(),
  };
  const errors = validateMcpSettings(settings);
  const message = errors.port ?? errors.authToken;
  if (message) return { ok: false, message };
  return { ok: true, settings };
}

export function createDefaultMcpStatus(): McpStatus {
  return {
    status: "disabled",
    host: MCP_HOST,
    port: null,
    url: null,
    lastError: null,
  };
}

/** Sanitize runtime MCP status returned by main. */
export function sanitizeMcpStatus(value: unknown): McpStatus {
  if (!isRecord(value)) return createDefaultMcpStatus();
  const status =
    value.status === "listening" || value.status === "error" || value.status === "disabled"
      ? value.status
      : "disabled";
  const host = typeof value.host === "string" && value.host ? value.host : MCP_HOST;
  const port = isValidMcpPort(value.port) ? value.port : null;
  const url =
    status === "listening" && typeof value.url === "string" && value.url ? value.url : null;
  const lastError = typeof value.lastError === "string" && value.lastError ? value.lastError : null;
  const startedAt =
    typeof value.startedAt === "number" && Number.isFinite(value.startedAt)
      ? value.startedAt
      : undefined;
  return {
    status,
    host,
    port,
    url,
    lastError,
    ...(startedAt !== undefined ? { startedAt } : {}),
  };
}

/** Ready-to-paste generic Streamable HTTP client configuration. */
export function buildMcpClientConfig(url: string, authToken: string) {
  return {
    mcpServers: {
      cheese: {
        type: "http",
        url,
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      },
    },
  };
}
