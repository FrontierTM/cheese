import { afterEach } from "bun:test";
import mc from "minecraft-protocol";
import type { AppService } from "@/main/app/AppService";
import { delay, getFreePort, removeDir, waitForEvent } from "./helpers";

export type MockBackend = ReturnType<typeof mc.createServer>;
export type MockClient = ReturnType<typeof mc.createClient>;

/** Registers afterEach cleanup for mock Minecraft backends and temp folders. */
export function registerTestResources(cleanupDelayMs = 40): {
  cleanups: string[];
  openBackends: MockBackend[];
  backends: MockBackend[];
} {
  const cleanups: string[] = [];
  const openBackends: MockBackend[] = [];
  afterEach(async () => {
    while (openBackends.length) {
      const backend = openBackends.pop();
      try {
        backend?.close();
      } catch {
        // already closed
      }
    }
    await delay(cleanupDelayMs);
    while (cleanups.length) {
      const dir = cleanups.pop();
      if (dir) removeDir(dir);
    }
  });
  return { cleanups, openBackends, backends: openBackends };
}

export interface StartedMockBackend {
  backend: MockBackend;
  port: number;
}

/** Starts a loopback mock Minecraft server and tracks it for cleanup. */
export async function startMockBackend(
  version: string,
  backends: MockBackend[],
): Promise<StartedMockBackend> {
  const backend = mc.createServer({
    version,
    "online-mode": false,
    host: "127.0.0.1",
    port: 0,
    keepAlive: false,
    hideErrors: true,
  });
  backend.on("error", () => undefined);
  backends.push(backend);
  await waitForEvent(backend, "listening");
  const port = (
    backend as unknown as { socketServer: { address(): { port: number } } }
  ).socketServer.address().port;
  return { backend, port };
}

/** Connects a local NMP client through an already-listening proxy session. */
export async function joinLoopbackClient(
  backend: MockBackend,
  version: string,
  listenPort: number,
  username = "LocalName",
  timeoutMs = 8000,
): Promise<{ client: MockClient; serverClient: unknown }> {
  const backendJoin = waitForEvent(backend, "playerJoin", timeoutMs);
  const client = mc.createClient({
    version,
    host: "127.0.0.1",
    port: listenPort,
    username,
    auth: "offline",
    hideErrors: true,
    keepAlive: false,
  });
  client.on("error", () => undefined);
  const clientJoin = waitForEvent(client, "playerJoin", timeoutMs);
  const [serverClient] = await Promise.all([backendJoin, clientJoin]);
  return { client, serverClient };
}

export interface StartProxyAndJoinOptions {
  service: AppService;
  version?: string;
  backendPort: number;
  backend?: MockBackend;
  openBackends?: MockBackend[];
  listenPort?: number;
  username?: string;
  timeoutMs?: number;
}

export interface ProxyJoinResult {
  listenPort: number;
  backend: MockBackend;
  client: MockClient;
  serverClient: unknown;
}

/** Points an AppService at a mock backend, starts listening, and joins a client. */
export async function startProxyAndJoin(
  options: StartProxyAndJoinOptions,
): Promise<ProxyJoinResult> {
  const { service, version = "1.20.4", backendPort, username, timeoutMs } = options;
  const backend = options.backend ?? options.openBackends?.[options.openBackends.length - 1];
  if (!backend) throw new Error("Backend did not start");
  const listenPort = options.listenPort ?? (await getFreePort());
  service.updateSettings({
    ...service.getSettings(),
    targetHost: "127.0.0.1",
    targetPort: backendPort,
    listenPort,
    version,
  });
  const started = await service.startListening(service.getSettings());
  if (!started.ok) throw new Error(started.error.message);
  const { client, serverClient } = await joinLoopbackClient(
    backend,
    version,
    listenPort,
    username,
    timeoutMs,
  );
  return { listenPort, backend, client, serverClient };
}

/** Starts a mock backend and joins a client through the service in one step. */
export async function startBackendProxy(options: {
  service: AppService;
  openBackends: MockBackend[];
  version?: string;
}): Promise<ProxyJoinResult & { backendPort: number }> {
  const version = options.version ?? "1.20.4";
  const { backend, port: backendPort } = await startMockBackend(version, options.openBackends);
  const joined = await startProxyAndJoin({
    service: options.service,
    version,
    backendPort,
    backend,
  });
  return { ...joined, backendPort };
}
