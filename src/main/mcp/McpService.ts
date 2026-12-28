import { timingSafeEqual } from "node:crypto";
import {
  type AuthInfo,
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  type McpHttpHandler,
  OAuthError,
  OAuthErrorCode,
  type OAuthTokenVerifier,
  originValidationResponse,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import type { McpUsageSnapshot } from "@shared/mcp/usage";
import {
  createDefaultMcpStatus,
  isValidMcpAuthToken,
  MCP_HOST,
  MCP_PATH,
  type McpSettings,
  type McpStatus,
  mcpEndpointUrl,
} from "@shared/settings/mcp";
import type { AppService } from "@/main/app/AppService";
import { createCheeseMcpServer } from "./createCheeseMcpServer";
import { McpUsageTracker } from "./McpUsageTracker";

type BunHttpServer = ReturnType<typeof Bun.serve>;

export type McpApplyResult = { ok: true; status: McpStatus } | { ok: false; message: string };

export interface McpServiceOptions {
  backend: AppService;
  now?: () => number;
  onError?: (error: Error) => void;
  /** Fired on every request or call state transition for live UI usage. */
  onUsageChanged?: (usage: McpUsageSnapshot) => void;
}

function createStaticTokenVerifier(expectedToken: string): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      const expected = Buffer.from(expectedToken, "utf8");
      const actual = Buffer.from(token, "utf8");
      const valid = expected.length === actual.length && timingSafeEqual(expected, actual);
      if (!valid) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid bearer token.");
      }
      return {
        token,
        clientId: "cheese-local-mcp",
        scopes: ["cheese"],
        // Local static bearer tokens do not expire while the server is running.
        expiresAt: 4_102_444_800,
      };
    },
  };
}

function describeListenError(error: unknown, port: number): string {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /EADDRINUSE|address already in use|port .*in use/i.test(message) ||
    (error as { code?: unknown } | null)?.code === "EADDRINUSE"
  ) {
    return `Port ${port} is already in use. Choose another MCP port in Settings.`;
  }
  return message || `Could not listen on ${MCP_HOST}:${port}.`;
}

/**
 * Owns the embedded MCP Streamable HTTP server: loopback-only binding, bearer
 * auth, host/origin validation, and per-request stateless MCP handlers that
 * expose the live Cheese workspace.
 */
export class McpService {
  private server: BunHttpServer | null = null;
  private handler: McpHttpHandler | null = null;
  private activeConfig: McpSettings | null = null;
  private status: McpStatus = createDefaultMcpStatus();
  private readonly usage: McpUsageTracker;

  constructor(private readonly options: McpServiceOptions) {
    this.usage = new McpUsageTracker({
      now: options.now,
      onChange: (usage) => options.onUsageChanged?.(usage),
    });
  }

  getStatus(): McpStatus {
    return structuredClone(this.status);
  }

  getUsage(): McpUsageSnapshot {
    return this.usage.snapshot();
  }

  private async stopListener(): Promise<void> {
    const server = this.server;
    const handler = this.handler;
    this.server = null;
    this.handler = null;
    if (server) {
      try {
        await server.stop(true);
      } catch {
        // The listener may already be closing; clearing state is what matters.
      }
    }
    if (handler) {
      try {
        await handler.close();
      } catch {
        // Best-effort cleanup of per-request MCP instances.
      }
    }
    this.usage.reset();
  }

  /**
   * Apply persisted MCP settings. Enabling starts (or restarts) the listener;
   * disabling stops it. Bind failures return a readable error so callers can
   * roll back preferences.
   */
  async applySettings(settings: McpSettings): Promise<McpApplyResult> {
    const next: McpSettings = { ...settings };
    const hasListener = this.server !== null || this.handler !== null;
    if (!next.enabled) {
      if (hasListener) await this.stopListener();
      this.activeConfig = next;
      this.status = createDefaultMcpStatus();
      return { ok: true, status: this.getStatus() };
    }

    if (!isValidMcpAuthToken(next.authToken)) {
      if (hasListener) await this.stopListener();
      else this.usage.reset();
      this.activeConfig = next;
      const message = "The MCP auth token is missing or invalid. Generate a new token in Settings.";
      this.status = {
        status: "error",
        host: MCP_HOST,
        port: next.port,
        url: null,
        lastError: message,
      };
      return { ok: false, message };
    }

    const unchanged =
      this.server !== null &&
      this.status.status === "listening" &&
      this.activeConfig?.enabled === true &&
      this.activeConfig.port === next.port &&
      this.activeConfig.authToken === next.authToken;
    if (unchanged) {
      return { ok: true, status: this.getStatus() };
    }

    if (hasListener) await this.stopListener();

    try {
      const handler = createMcpHandler(
        () => createCheeseMcpServer(this.options.backend, this.usage),
        {
          legacy: "stateless",
          responseMode: "auto",
          onerror: (error) => this.options.onError?.(error),
        },
      );
      const gate = requireBearerAuth({
        verifier: createStaticTokenVerifier(next.authToken),
        requiredScopes: ["cheese"],
      });

      const fetchHandler = async (request: Request): Promise<Response> => {
        const url = new URL(request.url);
        if (url.pathname !== MCP_PATH) {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
        const rejectedHost = hostHeaderValidationResponse(request, localhostAllowedHostnames());
        if (rejectedHost) {
          this.usage.recordRejectedRequest();
          return rejectedHost;
        }
        const rejectedOrigin = originValidationResponse(request, localhostAllowedOrigins());
        if (rejectedOrigin) {
          this.usage.recordRejectedRequest();
          return rejectedOrigin;
        }
        const auth = await gate(request);
        if (auth instanceof Response) {
          this.usage.recordRejectedRequest();
          return auth;
        }
        const requestHandle = this.usage.beginRequest();
        try {
          const response = await handler.fetch(request, { authInfo: auth });
          requestHandle.finish(response.ok ? "ok" : "error");
          return response;
        } catch (error) {
          requestHandle.finish("error");
          throw error;
        }
      };

      let server: BunHttpServer;
      try {
        server = Bun.serve({
          hostname: MCP_HOST,
          port: next.port,
          idleTimeout: 120,
          fetch: fetchHandler,
        });
      } catch (error) {
        await handler.close().catch(() => undefined);
        return this.applyFailure(error, next);
      }

      const boundPort = server.port ?? next.port;
      this.server = server;
      this.handler = handler;
      this.activeConfig = next;
      this.status = {
        status: "listening",
        host: MCP_HOST,
        port: boundPort,
        url: mcpEndpointUrl(boundPort),
        lastError: null,
        startedAt: this.options.now?.() ?? Date.now(),
      };
      return { ok: true, status: this.getStatus() };
    } catch (error) {
      return this.applyFailure(error, next);
    }
  }

  private applyFailure(error: unknown, next: McpSettings): McpApplyResult {
    const message = describeListenError(error, next.port);
    this.usage.reset();
    this.activeConfig = next;
    this.status = {
      status: "error",
      host: MCP_HOST,
      port: next.port,
      url: null,
      lastError: message,
    };
    return { ok: false, message };
  }

  async dispose(): Promise<void> {
    await this.stopListener();
    this.activeConfig = null;
    this.status = createDefaultMcpStatus();
  }
}
