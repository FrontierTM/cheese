// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { type AddressInfo, createServer as createTcpServer, type Socket } from "node:net";
import type { AppError } from "@shared/contracts/models";
import * as nbt from "prismarine-nbt";
import {
  getProtocolVersion,
  loadVersionData,
  protocol,
  SUPPORTED_VERSIONS,
  supportsFeature,
} from "@/main/protocol/catalog";
import { buildChatSignableForTests, ChatSigner } from "@/main/proxy/chat/chatSigning";
import { ProxyServer, type ProxyServerOptions } from "@/main/proxy/ProxyServer";
import {
  type CaptureRecordInput,
  resolveOfflineIdentity,
  type SessionIdentity,
} from "@/main/proxy/ProxySession";
import type { ProfileKeys, SessionJoinClient } from "@/main/proxy/upstreamEncryption";
import {
  captureConsoleWarningsAsync,
  decryptPkcs1,
  delay,
  waitForEvent,
  waitUntil,
} from "../support/helpers";

setDefaultTimeout(180_000);

// Use the bundled slim runtime for both the proxy and the mock backend/client
// so branch versions and every minecraft-data PC version are exercised.
const mc = protocol;

type AnyClient = ReturnType<typeof mc.createClient>;
type AnyServer = ReturnType<typeof mc.createServer>;
type NmpPacketHandler = (data: any, meta: any, buffer: Buffer, fullBuffer: Buffer) => void;

interface Harness {
  backend: AnyServer;
  proxy: ProxyServer;
  client: AnyClient;
  backendPort: number;
  proxyPort: number;
  captures: CaptureRecordInput[];
  errors: AppError[];
  stop: () => Promise<void>;
}

function backendPort(backend: AnyServer): number {
  return (backend as unknown as { socketServer: { address(): AddressInfo } }).socketServer.address()
    .port;
}

function successPacketFields(version: string): string[] {
  const protocolData = loadVersionData(version).protocol as {
    login?: {
      toClient?: {
        types?: { packet_success?: ["container", Array<{ name: string }>] };
      };
    };
  };
  return protocolData.login?.toClient?.types?.packet_success?.[1]?.map((field) => field.name) ?? [];
}

async function startBackend(version: string, motd = "Cheese test backend"): Promise<AnyServer> {
  const backend = mc.createServer({
    version,
    "online-mode": false,
    host: "127.0.0.1",
    port: 0,
    keepAlive: false,
    hideErrors: true,
    motd,
  });
  backend.on("error", () => undefined);
  // Newer branch protocols add required fields to the login success packet
  // (sessionId, options) that minecraft-protocol's mock server does not fill
  // in yet. Real servers always send them; fill defaults for the test backend.
  const successFields = successPacketFields(version);
  type ClientWrite = (name: string, data: unknown, ...rest: any[]) => unknown;
  backend.on("connection", (client) => {
    // NMP's mock server only understands login (2) and status (1) intents.
    // Real 1.20.5+ servers treat transfer (3) as a login-like connection.
    client.on("set_protocol", (packet: { nextState?: number }) => {
      if (packet?.nextState === 3) {
        (client as unknown as { state: string }).state = protocol.states.LOGIN;
      }
    });
    const writer = client as unknown as { write: ClientWrite };
    const write = writer.write.bind(client);
    writer.write = (name, data, ...rest) => {
      if (name === "success" && data && typeof data === "object") {
        const patched: Record<string, unknown> = { ...(data as Record<string, unknown>) };
        for (const field of successFields) {
          if (field in patched) continue;
          if (field === "sessionId") patched[field] = randomUUID();
          else if (field === "options") patched[field] = 0;
        }
        return write(name, patched, ...rest);
      }
      return write(name, data, ...rest);
    };
  });
  await waitForEvent(backend, "listening");
  return backend;
}

function forceTransferIntent(client: AnyClient): void {
  const writer = client as unknown as {
    write: (name: string, data: unknown, ...rest: any[]) => unknown;
  };
  const write = writer.write.bind(client);
  let rewritten = false;
  writer.write = (name, data, ...rest) => {
    if (!rewritten && name === "set_protocol" && data && typeof data === "object") {
      rewritten = true;
      return write(name, { ...(data as Record<string, unknown>), nextState: 3 }, ...rest);
    }
    return write(name, data, ...rest);
  };
}

async function startHarness(
  version: string,
  options: {
    clientVersion?: string;
    clientUsername?: string;
    identity?: SessionIdentity;
    spoofHost?: string;
    spoofUuid?: string;
    forgeFml?: string;
    clientFakeHost?: string;
    joinServer?: SessionJoinClient;
    authorizeTransfer?: ProxyServerOptions["authorizeTransfer"];
    backend?: AnyServer;
    keepAliveBackend?: boolean;
    transferIntent?: boolean;
  } = {},
): Promise<Harness & { serverClient?: AnyClient }> {
  const backend = options.backend ?? (await startBackend(version));
  const captures: CaptureRecordInput[] = [];
  const errors: AppError[] = [];
  const proxy = new ProxyServer({
    host: "127.0.0.1",
    port: 0,
    version,
    targetHost: "127.0.0.1",
    targetPort: backendPort(backend),
    spoofHost: options.spoofHost,
    spoofUuid: options.spoofUuid,
    forgeFml: options.forgeFml,
    identity: options.identity ?? resolveOfflineIdentity("Tester"),
    joinServer: options.joinServer,
    authorizeTransfer: options.authorizeTransfer,
    capture: (record) => captures.push(record),
    onError: (error) => errors.push(error),
  });
  const bound = await proxy.start();

  let serverClient: AnyClient | undefined;
  backend.on("playerJoin", (client) => {
    serverClient = client as AnyClient;
  });

  const client = mc.createClient({
    version: options.clientVersion ?? version,
    host: "127.0.0.1",
    port: bound.port,
    username: options.clientUsername ?? "LocalName",
    auth: "offline",
    fakeHost: options.clientFakeHost,
    hideErrors: true,
    keepAlive: false,
  });
  if (options.transferIntent) forceTransferIntent(client);
  let stopped = false;
  client.on("error", (error) => {
    if (!stopped)
      errors.push({ code: "test_client_error", title: "client", message: error.message });
  });
  backend.on("error", () => undefined);

  const stop = async () => {
    stopped = true;
    try {
      client.end();
    } catch {
      // already closed
    }
    await proxy.stop();
    backend.close();
    await delay(60);
  };

  const backendJoin = waitForEvent(backend, "playerJoin", 8000);
  const clientJoin = waitForEvent(client, "playerJoin", 8000);
  try {
    await Promise.all([backendJoin, clientJoin]);
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    backend,
    proxy,
    client,
    backendPort: backendPort(backend),
    proxyPort: bound.port,
    captures,
    errors,
    stop,
    serverClient,
  };
}

function keepAliveValue(version: string): bigint | number {
  return getProtocolVersion(version) >= 340 ? 4242n : 4242;
}

function waitForKeepAlive(client: AnyClient, timeoutMs = 5000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("keep-alive timeout")), timeoutMs);
    client.on("packet", ((data: any, meta: { state: string; name: string }) => {
      if (meta.state === "play" && meta.name === "keep_alive") {
        clearTimeout(timer);
        resolve(data.keepAliveId);
      }
    }) as NmpPacketHandler);
  });
}

async function startLoginRejectionTest() {
  const backend = await startBackend("1.20.4");
  let backendLogin = false;
  backend.on("login", () => {
    backendLogin = true;
  });
  const captures: CaptureRecordInput[] = [];
  const errors: AppError[] = [];
  const proxy = new ProxyServer({
    host: "127.0.0.1",
    port: 0,
    version: "1.20.4",
    targetHost: "127.0.0.1",
    targetPort: backendPort(backend),
    identity: resolveOfflineIdentity("Tester"),
    capture: (record) => captures.push(record),
    onError: (error) => errors.push(error),
  });
  const bound = await proxy.start();
  return { backend, proxy, bound, captures, errors, didReachBackend: () => backendLogin };
}

async function expectUpstreamServerHost(
  harness: Harness & { serverClient?: AnyClient },
  expectedHost: string,
): Promise<void> {
  const serverClient = harness.serverClient as unknown as { serverHost: string };
  expect(serverClient.serverHost).toBe(expectedHost);
  const handshake = harness.captures.find(
    (record) => record.direction === "outgoing" && record.name === "set_protocol",
  );
  expect(handshake?.data).toMatchObject({ serverHost: expectedHost });
  expect(harness.errors).toEqual([]);
}

describe("proxy protocol coverage", () => {
  test("completes login, configuration and play for every supported version", async () => {
    const summary: string[] = [];
    for (const version of SUPPORTED_VERSIONS) {
      const backend = await startBackend(version);
      const harness = await startHarness(version, { backend });
      try {
        const firstKeepAlive = waitForKeepAlive(harness.client);

        (harness.serverClient as unknown as { write(name: string, data: unknown): void }).write(
          "keep_alive",
          { keepAliveId: keepAliveValue(version) },
        );

        const received = await firstKeepAlive;
        expect(String(received)).toBe(String(keepAliveValue(version)));
        expect(harness.errors).toEqual([]);

        const outgoingLoginStart = harness.captures.find(
          (record) => record.direction === "outgoing" && record.name === "login_start",
        );
        expect(outgoingLoginStart?.data).toMatchObject({ username: "Tester" });
        expect(outgoingLoginStart?.provenance).toEqual({
          kind: "proxy_generated",
          reason: "login_start",
        });
        expect(
          harness.captures.find(
            (record) => record.direction === "outgoing" && record.name === "set_protocol",
          )?.provenance,
        ).toEqual({ kind: "proxy_generated", reason: "handshake" });
        expect(
          harness.captures.find(
            (record) => record.direction === "incoming" && record.name === "keep_alive",
          )?.provenance,
        ).toEqual({ kind: "relayed" });
        expect(
          harness.captures.find(
            (record) =>
              record.direction === "incoming" &&
              record.state === "login" &&
              record.name === "success",
          )?.provenance,
        ).toEqual({ kind: "relayed" });
        expect(
          harness.captures.some(
            (record) => record.direction === "incoming" && record.name === "keep_alive",
          ),
        ).toBe(true);

        if (supportsFeature(version, "hasConfigurationState")) {
          expect(
            harness.captures.some(
              (record) =>
                record.state === "configuration" && record.name === "finish_configuration",
            ),
          ).toBe(true);
          expect(
            harness.captures.find(
              (record) => record.direction === "outgoing" && record.name === "login_acknowledged",
            )?.provenance,
          ).toEqual({ kind: "proxy_generated", reason: "login_acknowledged" });
        }
        summary.push(version);
      } finally {
        await harness.stop();
      }
    }
    expect(summary).toEqual([...SUPPORTED_VERSIONS]);
  });

  test("forwards server-list pings as unauthenticated status sessions", async () => {
    const backend = await startBackend("1.20.4", "Cheese status backend");
    const captures: CaptureRecordInput[] = [];
    const errors: AppError[] = [];
    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version: "1.20.4",
      targetHost: "127.0.0.1",
      targetPort: backendPort(backend),
      forgeFml: "FML2",
      identity: resolveOfflineIdentity("Tester"),
      capture: (record) => captures.push(record),
      onError: (error) => errors.push(error),
    });
    const bound = await proxy.start();

    try {
      const result = (await mc.ping({
        host: "127.0.0.1",
        port: bound.port,
        version: "1.20.4",
      })) as unknown as { version: { protocol: number }; description: unknown };
      expect(result.version.protocol).toBe(765);
      expect(JSON.stringify(result.description)).toContain("Cheese status backend");
      await delay(300);
      expect(errors).toEqual([]);

      const names = captures.map(
        (capture) => `${capture.state}:${capture.direction}:${capture.name}`,
      );
      expect(names).toContain("handshaking:outgoing:set_protocol");
      expect(names).toContain("status:outgoing:ping_start");
      expect(names).toContain("status:incoming:server_info");
      expect(names).toContain("status:incoming:ping");
      expect(captures.find((capture) => capture.name === "set_protocol")?.data).toMatchObject({
        nextState: 1,
        serverHost: "127.0.0.1\u0000FML2\u0000",
      });
    } finally {
      await proxy.stop();
      backend.close();
      await delay(60);
    }
  });

  test("forwards status pings from clients of other versions", async () => {
    const backend = await startBackend("1.20.4");
    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version: "1.20.4",
      targetHost: "127.0.0.1",
      targetPort: backendPort(backend),
      identity: resolveOfflineIdentity("Tester"),
      capture: () => undefined,
      onError: () => undefined,
    });
    const bound = await proxy.start();
    try {
      const result = (await mc.ping({
        host: "127.0.0.1",
        port: bound.port,
        version: "1.8.8",
      })) as unknown as { version: { protocol: number } };
      expect(result.version.protocol).toBeGreaterThan(0);
    } finally {
      await proxy.stop();
      backend.close();
      await delay(60);
    }
  });

  test("rejects a mismatched login handshake before contacting the backend", async () => {
    const { backend, proxy, bound, captures, errors, didReachBackend } =
      await startLoginRejectionTest();

    try {
      await captureConsoleWarningsAsync(async (warnings) => {
        const client = mc.createClient({
          version: "1.20.1",
          host: "127.0.0.1",
          port: bound.port,
          username: "WrongVersion",
          auth: "offline",
          hideErrors: true,
        });
        client.on("error", () => undefined);
        const disconnectReason = new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("disconnect timeout")), 5000);
          client.on("packet", ((
            data: { reason?: string },
            meta: { state: string; name: string },
          ) => {
            if (meta.state === "login" && meta.name === "disconnect") {
              clearTimeout(timer);
              resolve(String(data.reason ?? ""));
            }
          }) as NmpPacketHandler);
        });
        const reason = await disconnectReason;
        await waitForEvent(client, "end", 5000);
        await delay(150);

        expect(reason).toContain("1.20.4");
        expect(reason).toContain("1.20.1");
        expect(didReachBackend()).toBe(false);
        expect(captures).toHaveLength(0);
        expect(errors).toEqual([]);
        expect(
          warnings.some(
            (line) => line.includes("Protocol diagnostic") && line.includes("login_start"),
          ),
        ).toBe(true);
      });
    } finally {
      await proxy.stop();
      backend.close();
      await delay(60);
    }
  });

  test("applies spoofed host and UUID to the upstream login while keeping account identity", async () => {
    const harness = await startHarness("1.20.4", {
      clientUsername: "LocalName",
      spoofHost: "virtual.example.org",
      spoofUuid: "11111111-2222-4333-8444-555555555555",
    });
    try {
      const serverClient = harness.serverClient as unknown as {
        username: string;
        serverHost: string;
      };
      expect(serverClient.username).toBe("Tester");
      expect(serverClient.serverHost).toBe("virtual.example.org");

      const handshake = harness.captures.find(
        (record) => record.direction === "outgoing" && record.name === "set_protocol",
      );
      expect(handshake?.data).toMatchObject({ serverHost: "virtual.example.org" });
      expect(handshake?.provenance).toEqual({ kind: "proxy_generated", reason: "handshake" });

      const loginStart = harness.captures.find(
        (record) => record.direction === "outgoing" && record.name === "login_start",
      );
      expect(loginStart?.data).toMatchObject({
        username: "Tester",
        playerUUID: "11111111-2222-4333-8444-555555555555",
      });
      expect(loginStart?.provenance).toEqual({
        kind: "proxy_generated",
        reason: "login_start",
      });

      const success = harness.captures.find(
        (record) => record.direction === "incoming" && record.name === "success",
      );
      expect(success?.data).toMatchObject({
        username: "Tester",
        uuid: "11111111-2222-4333-8444-555555555555",
      });
      expect(success?.provenance).toEqual({
        kind: "proxy_rewritten",
        reason: "spoofed_uuid",
      });
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("appends the configured Forge FML marker to the upstream login handshake", async () => {
    const harness = await startHarness("1.20.4", { forgeFml: "FML3" });
    try {
      const serverClient = harness.serverClient as unknown as { serverHost: string };
      expect(serverClient.serverHost).toBe("127.0.0.1\u0000FML3\u0000");
      const handshake = harness.captures.find(
        (record) => record.direction === "outgoing" && record.name === "set_protocol",
      );
      expect(handshake?.data).toMatchObject({ serverHost: "127.0.0.1\u0000FML3\u0000" });
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("preserves client Forge FML markers automatically", async () => {
    const fakeHost = "127.0.0.1\u0000FML3\u0000";
    const harness = await startHarness("1.20.4", { clientFakeHost: fakeHost });
    try {
      await expectUpstreamServerHost(harness, fakeHost);
    } finally {
      await harness.stop();
    }
  });

  test("preserves Minecraft 26.4 handshake query properties", async () => {
    const fakeHost = "127.0.0.1?_id=abc&_o=play.example.com%3A25565&custom=yes";
    const harness = await startHarness("26.4", { clientFakeHost: fakeHost });
    try {
      await expectUpstreamServerHost(harness, fakeHost);
    } finally {
      await harness.stop();
    }
  });

  test("adds Forge 26.4 markers as the FORGE query property", async () => {
    const harness = await startHarness("26.4", { forgeFml: "FORGE" });
    try {
      const serverClient = harness.serverClient as unknown as { serverHost: string };
      expect(serverClient.serverHost).toBe("127.0.0.1?FORGE=0");
      const handshake = harness.captures.find(
        (record) => record.direction === "outgoing" && record.name === "set_protocol",
      );
      expect(handshake?.data).toMatchObject({ serverHost: "127.0.0.1?FORGE=0" });
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("re-enters configuration from play and resumes forwarding", async () => {
    const harness = await startHarness("1.20.4");
    const serverClient = harness.serverClient as unknown as {
      write(name: string, data: unknown): void;
      state: unknown;
    };
    try {
      const keepAliveAfterReconfig = new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("post-reconfigure keep-alive timeout")),
          5000,
        );
        harness.client.on("packet", ((data: any, meta: { state: string; name: string }) => {
          if (meta.state === "play" && meta.name === "keep_alive") {
            clearTimeout(timer);
            resolve(data.keepAliveId);
          }
        }) as NmpPacketHandler);
      });

      serverClient.write("start_configuration", {});
      await delay(150);
      serverClient.state = protocol.states.CONFIGURATION;
      serverClient.write("finish_configuration", {});

      await delay(250);
      serverClient.state = protocol.states.PLAY;
      serverClient.write("keep_alive", { keepAliveId: 9001n });

      expect(String(await keepAliveAfterReconfig)).toBe("9001");
      expect(harness.errors).toEqual([]);

      const names = harness.captures.map(
        (record) => `${record.state}:${record.direction}:${record.name}`,
      );
      expect(names).toContain("play:incoming:start_configuration");
      expect(names).toContain("play:outgoing:configuration_acknowledged");
      expect(names).toContain("configuration:incoming:finish_configuration");
      expect(names).toContain("configuration:outgoing:finish_configuration");
      expect(names).toContain("play:incoming:keep_alive");
    } finally {
      await harness.stop();
    }
  });

  test("accepts transfer handshake intent (nextState 3) on 1.20.5+ and preserves it upstream", async () => {
    const harness = await startHarness("1.20.5", { transferIntent: true });
    try {
      expect(harness.errors).toEqual([]);
      const handshake = harness.captures.find(
        (record) => record.direction === "outgoing" && record.name === "set_protocol",
      );
      expect(handshake?.data).toMatchObject({ nextState: 3 });

      const keepAlive = waitForKeepAlive(harness.client);
      (harness.serverClient as unknown as { write(name: string, data: unknown): void }).write(
        "keep_alive",
        { keepAliveId: 8181n },
      );
      expect(String(await keepAlive)).toBe("8181");
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("rejects transfer handshake intent on versions before 1.20.5", async () => {
    const { backend, proxy, bound, captures, errors, didReachBackend } =
      await startLoginRejectionTest();
    let client: AnyClient | undefined;
    try {
      client = mc.createClient({
        version: "1.20.4",
        host: "127.0.0.1",
        port: bound.port,
        username: "OldTransfer",
        auth: "offline",
        hideErrors: true,
        keepAlive: false,
      });
      forceTransferIntent(client);
      client.on("error", () => undefined);
      const reason = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("disconnect timeout")), 5000);
        client!.on("packet", ((
          data: { reason?: string },
          meta: { state: string; name: string },
        ) => {
          if (meta.state === "login" && meta.name === "disconnect") {
            clearTimeout(timer);
            resolve(String(data.reason ?? ""));
          }
        }) as NmpPacketHandler);
      });
      await waitForEvent(client, "end", 5000);
      await delay(100);
      expect(reason).toContain("1.20.5");
      expect(didReachBackend()).toBe(false);
      expect(captures).toHaveLength(0);
      expect(errors).toEqual([]);
    } finally {
      try {
        client?.end();
      } catch {
        // already closed
      }
      await proxy.stop();
      backend.close();
      await delay(60);
    }
  });

  test("asks before rewriting a play transfer and routes the next connection to the new target", async () => {
    const destination = await startBackend("1.20.5");
    let resolveAuth: ((verdict: "allow" | "deny") => void) | undefined;
    let authRequest:
      | Parameters<NonNullable<ProxyServerOptions["authorizeTransfer"]>>[0]
      | undefined;
    const harness = await startHarness("1.20.5", {
      authorizeTransfer: (request) => {
        authRequest = request;
        return new Promise((resolve) => {
          resolveAuth = resolve;
        });
      },
    });
    let secondClient: AnyClient | undefined;
    try {
      const transferPackets: Array<{ host: string; port: number }> = [];
      harness.client.on("packet", ((
        data: { host: string; port: number },
        meta: { state: string; name: string },
      ) => {
        if (meta.name === "transfer") transferPackets.push(data);
      }) as NmpPacketHandler);

      const destinationPort = backendPort(destination);
      (harness.serverClient as unknown as { write(name: string, data: unknown): void }).write(
        "transfer",
        { host: "127.0.0.1", port: destinationPort },
      );

      await waitUntil(() => authRequest !== undefined, 3000, "transfer prompt");
      expect(authRequest).toMatchObject({
        version: "1.20.5",
        state: "play",
        host: "127.0.0.1",
        port: destinationPort,
        fromHost: "127.0.0.1",
        fromPort: harness.backendPort,
      });
      await delay(100);
      expect(transferPackets).toHaveLength(0);

      resolveAuth?.("allow");
      await waitUntil(() => transferPackets.length === 1, 3000, "rewritten transfer packet");
      const rewritten = transferPackets[0]!;
      expect(rewritten.host).toBe("127.0.0.1");
      expect(rewritten.port).not.toBe(harness.proxyPort);
      expect(rewritten.port).not.toBe(destinationPort);

      const destinationJoin = waitForEvent(destination, "playerJoin", 8000);
      secondClient = mc.createClient({
        version: "1.20.5",
        host: rewritten.host,
        port: rewritten.port,
        username: "LocalName",
        auth: "offline",
        hideErrors: true,
        keepAlive: false,
      });
      forceTransferIntent(secondClient);
      secondClient.on("error", () => undefined);
      const secondJoin = waitForEvent(secondClient, "playerJoin", 8000);
      await Promise.all([destinationJoin, secondJoin]);

      await waitUntil(
        () =>
          harness.captures.some(
            (record) =>
              record.direction === "outgoing" &&
              record.name === "set_protocol" &&
              (record.data as { nextState?: number }).nextState === 3,
          ),
        3000,
        "upstream transfer handshake",
      );
      const transferCapture = harness.captures.find(
        (record) => record.direction === "incoming" && record.name === "transfer",
      );
      expect(transferCapture).toMatchObject({
        state: "play",
        data: { host: rewritten.host, port: rewritten.port },
        provenance: { kind: "proxy_rewritten", reason: "transfer_redirect" },
      });
      const denied = harness.proxy.resend(
        transferCapture!.sessionId,
        transferCapture!.state,
        transferCapture!.direction,
        transferCapture!.name,
        transferCapture!.raw,
      );
      expect(denied.ok).toBe(false);
      expect(harness.errors).toEqual([]);
    } finally {
      try {
        secondClient?.end();
      } catch {
        // already closed
      }
      await harness.stop();
      destination.close();
      await delay(60);
    }
  });

  test("handles a transfer packet during configuration", async () => {
    const destination = await startBackend("1.20.5");
    const backend = await startBackend("1.20.5");
    backend.on("login", (serverClient: AnyClient) => {
      const writer = serverClient as unknown as {
        state: string;
        write(name: string, data: unknown): void;
        prependOnceListener(event: string, listener: () => void): void;
      };
      writer.prependOnceListener("login_acknowledged", () => {
        writer.state = protocol.states.CONFIGURATION;
        writer.write("transfer", { host: "127.0.0.1", port: backendPort(destination) });
      });
    });

    const captures: CaptureRecordInput[] = [];
    const errors: AppError[] = [];
    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version: "1.20.5",
      targetHost: "127.0.0.1",
      targetPort: backendPort(backend),
      identity: resolveOfflineIdentity("Tester"),
      authorizeTransfer: async () => "allow",
      capture: (record) => captures.push(record),
      onError: (error) => errors.push(error),
    });
    const bound = await proxy.start();
    let client: AnyClient | undefined;
    let secondClient: AnyClient | undefined;
    try {
      client = mc.createClient({
        version: "1.20.5",
        host: "127.0.0.1",
        port: bound.port,
        username: "LocalName",
        auth: "offline",
        hideErrors: true,
        keepAlive: false,
      });
      client.on("error", () => undefined);
      const rewritten = await new Promise<{ host: string; port: number }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("configuration transfer timeout")), 6000);
        client!.on("packet", ((data: unknown, meta: { state: string; name: string }) => {
          if (meta.state === "configuration" && meta.name === "transfer") {
            clearTimeout(timer);
            resolve(data as { host: string; port: number });
          }
        }) as NmpPacketHandler);
      });
      expect(rewritten.host).toBe("127.0.0.1");
      expect(rewritten.port).not.toBe(bound.port);
      expect(rewritten.port).not.toBe(backendPort(destination));
      expect(
        captures.find(
          (record) =>
            record.direction === "incoming" &&
            record.state === "configuration" &&
            record.name === "transfer",
        )?.provenance,
      ).toEqual({ kind: "proxy_rewritten", reason: "transfer_redirect" });

      const destinationJoin = waitForEvent(destination, "playerJoin", 8000);
      secondClient = mc.createClient({
        version: "1.20.5",
        host: rewritten.host,
        port: rewritten.port,
        username: "LocalName",
        auth: "offline",
        hideErrors: true,
        keepAlive: false,
      });
      forceTransferIntent(secondClient);
      secondClient.on("error", () => undefined);
      await Promise.all([destinationJoin, waitForEvent(secondClient, "playerJoin", 8000)]);
      expect(errors).toEqual([]);
    } finally {
      for (const c of [client, secondClient]) {
        try {
          c?.end();
        } catch {
          // already closed
        }
      }
      await proxy.stop();
      backend.close();
      destination.close();
      await delay(60);
    }
  });

  test("keeps concurrent transfer redirects isolated per transfer endpoint", async () => {
    const primary = await startBackend("1.20.5");
    const destinationA = await startBackend("1.20.5");
    const destinationB = await startBackend("1.20.5");
    const backendClients: AnyClient[] = [];
    primary.on("playerJoin", (serverClient) => {
      backendClients.push(serverClient as AnyClient);
    });
    const destinationClientsA: AnyClient[] = [];
    const destinationClientsB: AnyClient[] = [];
    destinationA.on("playerJoin", (serverClient) => {
      destinationClientsA.push(serverClient as AnyClient);
    });
    destinationB.on("playerJoin", (serverClient) => {
      destinationClientsB.push(serverClient as AnyClient);
    });

    const pendingAuth: Array<() => void> = [];
    const captures: CaptureRecordInput[] = [];
    const errors: AppError[] = [];
    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version: "1.20.5",
      targetHost: "127.0.0.1",
      targetPort: backendPort(primary),
      identity: resolveOfflineIdentity("Tester"),
      authorizeTransfer: () =>
        new Promise((resolve) => {
          pendingAuth.push(() => resolve("allow"));
          if (pendingAuth.length === 2) {
            for (const resolveAuth of pendingAuth) resolveAuth();
          }
        }),
      capture: (record) => captures.push(record),
      onError: (error) => errors.push(error),
    });
    const bound = await proxy.start();
    const localClients: AnyClient[] = [];
    const redirectedClients: AnyClient[] = [];
    try {
      const makeClient = (port: number, host = "127.0.0.1"): AnyClient => {
        const client = mc.createClient({
          version: "1.20.5",
          host,
          port,
          username: "LocalName",
          auth: "offline",
          hideErrors: true,
          keepAlive: false,
        });
        client.on("error", () => undefined);
        return client;
      };
      const clientOne = makeClient(bound.port);
      const clientTwo = makeClient(bound.port);
      localClients.push(clientOne, clientTwo);
      await Promise.all([
        waitForEvent(clientOne, "playerJoin", 8000),
        waitForEvent(clientTwo, "playerJoin", 8000),
        waitUntil(() => backendClients.length === 2, 8000, "two backend joins"),
      ]);

      const markerPromises = localClients.map(
        (client) =>
          new Promise<bigint>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("marker timeout")), 5000);
            client.on("packet", ((data: { keepAliveId: bigint | number }, meta: any) => {
              if (meta.state !== "play" || meta.name !== "keep_alive") return;
              const id = BigInt(data.keepAliveId);
              if (id === 101n || id === 102n) {
                clearTimeout(timer);
                resolve(id);
              }
            }) as NmpPacketHandler);
          }),
      );
      (backendClients[0] as unknown as { write(name: string, data: unknown): void }).write(
        "keep_alive",
        { keepAliveId: 101n },
      );
      (backendClients[1] as unknown as { write(name: string, data: unknown): void }).write(
        "keep_alive",
        { keepAliveId: 102n },
      );
      const markers = await Promise.all(markerPromises);

      const transferPromises = localClients.map(
        (client) =>
          new Promise<{ host: string; port: number }>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("transfer timeout")), 5000);
            client.on("packet", ((data: { host: string; port: number }, meta: any) => {
              if (meta.name === "transfer") {
                clearTimeout(timer);
                resolve(data);
              }
            }) as NmpPacketHandler);
          }),
      );
      (backendClients[0] as unknown as { write(name: string, data: unknown): void }).write(
        "transfer",
        { host: "127.0.0.1", port: backendPort(destinationA) },
      );
      (backendClients[1] as unknown as { write(name: string, data: unknown): void }).write(
        "transfer",
        { host: "127.0.0.1", port: backendPort(destinationB) },
      );
      await waitUntil(() => pendingAuth.length === 2, 3000, "two transfer prompts");
      const transfers = await Promise.all(transferPromises);
      const endpointByMarker = new Map<bigint, { host: string; port: number }>();
      for (let index = 0; index < markers.length; index += 1) {
        endpointByMarker.set(markers[index]!, transfers[index]!);
      }
      const endpointA = endpointByMarker.get(101n)!;
      const endpointB = endpointByMarker.get(102n)!;
      expect(endpointA.port).not.toBe(endpointB.port);
      expect(endpointA.port).not.toBe(bound.port);
      expect(endpointB.port).not.toBe(bound.port);

      const redirectOne = makeClient(endpointA.port, endpointA.host);
      const redirectTwo = makeClient(endpointB.port, endpointB.host);
      forceTransferIntent(redirectOne);
      forceTransferIntent(redirectTwo);
      redirectedClients.push(redirectOne, redirectTwo);
      await Promise.all([
        waitForEvent(redirectOne, "playerJoin", 8000),
        waitForEvent(redirectTwo, "playerJoin", 8000),
        waitUntil(() => destinationClientsA.length === 1, 8000, "destination A join"),
        waitUntil(() => destinationClientsB.length === 1, 8000, "destination B join"),
      ]);

      const keepAliveFor = (client: AnyClient, expected: bigint) =>
        new Promise<bigint>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("destination keep-alive timeout")), 5000);
          client.on("packet", ((data: { keepAliveId: bigint | number }, meta: any) => {
            if (meta.state !== "play" || meta.name !== "keep_alive") return;
            if (BigInt(data.keepAliveId) === expected) {
              clearTimeout(timer);
              resolve(expected);
            }
          }) as NmpPacketHandler);
        });
      const keepAliveOne = keepAliveFor(redirectOne, 201n);
      const keepAliveTwo = keepAliveFor(redirectTwo, 202n);
      (destinationClientsA[0] as unknown as { write(name: string, data: unknown): void }).write(
        "keep_alive",
        { keepAliveId: 201n },
      );
      (destinationClientsB[0] as unknown as { write(name: string, data: unknown): void }).write(
        "keep_alive",
        { keepAliveId: 202n },
      );
      expect(await keepAliveOne).toBe(201n);
      expect(await keepAliveTwo).toBe(202n);
      expect(captures.filter((record) => record.name === "transfer")).toHaveLength(2);
      expect(errors).toEqual([]);
    } finally {
      for (const client of [...redirectedClients, ...localClients]) {
        try {
          client.end();
        } catch {
          // already closed
        }
      }
      await proxy.stop();
      primary.close();
      destinationA.close();
      destinationB.close();
      await delay(60);
    }
  });

  test("blocks a denied transfer without forwarding it", async () => {
    const harness = await startHarness("1.20.5", {
      authorizeTransfer: async () => "deny",
    });
    try {
      const transferPackets: unknown[] = [];
      const kicks: string[] = [];
      harness.client.on("packet", ((data: unknown, meta: { state: string; name: string }) => {
        if (meta.name === "transfer") transferPackets.push(data);
        if (meta.state === "play" && meta.name === "kick_disconnect") {
          kicks.push(JSON.stringify(data));
        }
      }) as NmpPacketHandler);

      (harness.serverClient as unknown as { write(name: string, data: unknown): void }).write(
        "transfer",
        { host: "127.0.0.1", port: 25565 },
      );
      await waitUntil(() => kicks.length === 1, 3000, "kick after denied transfer");
      expect(kicks[0]).toContain("blocked the transfer");
      expect(transferPackets).toHaveLength(0);
      await waitUntil(() => harness.proxy.activeSessions === 0, 3000, "denied session close");
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("keeps offline-mode servers unsigned, without a session update or local acks", async () => {
    const version = "1.20.5";
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const profileKeys: ProfileKeys = {
      public: publicKey,
      private: privateKey,
      publicDER: publicKey.export({ type: "spki", format: "der" }) as Buffer,
      privateDER: privateKey.export({ type: "pkcs8", format: "der" }) as Buffer,
      signature: Buffer.alloc(256, 1),
      signatureV2: Buffer.alloc(256, 2),
      expiresOn: new Date(1_800_000_000_000),
    };
    const senderUuid = "11111111-2222-4333-8444-555555555555";
    const identity: SessionIdentity = {
      mode: "microsoft",
      username: "ChatUser",
      uuid: senderUuid,
      profileId: "11111111222243338444555555555555",
      accessToken: "test-access-token",
      profileKeys,
    };
    const backend = await startBackend(version);
    const received = {
      sessions: [] as any[],
      chats: [] as any[],
      acks: [] as any[],
    };
    backend.on("login", (client) => {
      const target = client as unknown as {
        removeAllListeners(event: string): void;
        on(event: string, listener: (packet: any) => void): void;
      };
      target.removeAllListeners("chat_session_update");
      target.removeAllListeners("chat_message");
      target.removeAllListeners("message_acknowledgement");
      target.on("chat_session_update", (packet) => received.sessions.push(packet));
      target.on("chat_message", (packet) => received.chats.push(packet));
      target.on("message_acknowledgement", (packet) => received.acks.push(packet));
    });
    const harness = await startHarness(version, { identity, backend });
    try {
      // The backend is offline-mode (no encryption, offline UUID). A real
      // client sends no chat_session_update and signs nothing.
      await delay(250);
      expect(received.sessions).toHaveLength(0);
      expect(
        harness.captures.find(
          (record) =>
            record.direction === "outgoing" &&
            record.state === "play" &&
            record.name === "chat_session_update",
        ),
      ).toBeUndefined();

      const localChat = (harness.client as unknown as { chat(message: string): void }).chat;
      localChat.call(harness.client, "hello offline");
      await waitUntil(() => received.chats.length === 1, 5000, "unsigned chat message");
      const chat = received.chats[0];
      expect(chat.message).toBe("hello offline");
      expect(chat.signature?.length ?? 0).toBe(0);

      (harness.client as unknown as { write(name: string, data: unknown): void }).write(
        "message_acknowledgement",
        { count: 1 },
      );
      (harness.client as unknown as { write(name: string, data: unknown): void }).write(
        "chat_session_update",
        {
          sessionUUID: "22222222-2222-4222-8222-222222222222",
          expireTime: BigInt(Date.now() + 100_000),
          publicKey: Buffer.alloc(8, 3),
          signature: Buffer.alloc(8, 4),
        },
      );
      await delay(200);
      expect(received.acks).toHaveLength(0);
      expect(received.sessions).toHaveLength(0);

      const capturedChat = harness.captures.find(
        (record) =>
          record.direction === "outgoing" &&
          record.state === "play" &&
          record.name === "chat_message",
      );
      expect(capturedChat?.data).toMatchObject({ message: "hello offline" });
      expect(capturedChat?.provenance).toEqual({
        kind: "proxy_rewritten",
        reason: "chat_signing",
      });

      // 65 unseen signed server messages trigger a proxy-generated acknowledgement.
      const serverWriter = harness.serverClient as unknown as {
        write(name: string, data: unknown): void;
      };
      for (let index = 0; index < 65; index += 1) {
        serverWriter.write("player_chat", {
          senderUuid,
          index,
          signature: Buffer.alloc(256, 7),
          plainMessage: "from server",
          timestamp: 1n,
          salt: 2n,
          previousMessages: [],
          filterType: 0,
          type: 0,
          networkName: {},
        });
      }
      await waitUntil(() => received.acks.length === 1, 5000, "generated chat acknowledgement");
      const capturedAck = harness.captures.find(
        (record) =>
          record.direction === "outgoing" &&
          record.state === "play" &&
          record.name === "message_acknowledgement",
      );
      expect(capturedAck?.provenance).toEqual({
        kind: "proxy_generated",
        reason: "chat_acknowledgement",
      });
      expect(harness.errors).toEqual([]);
    } finally {
      await harness.stop();
    }
  });

  test("opens a chat session and signs chat when an encrypted server assigns the account UUID", async () => {
    const version = "1.20.1";
    const serverKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const serverPublicDer = serverKeys.publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const verifyToken = randomBytes(4);
    const serverId = "local-test";
    const accountKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const accountPublicKey = accountKeys.publicKey;
    const profileKeys: ProfileKeys = {
      public: accountPublicKey,
      private: accountKeys.privateKey,
      publicDER: accountPublicKey.export({ type: "spki", format: "der" }) as Buffer,
      privateDER: accountKeys.privateKey.export({ type: "pkcs8", format: "der" }) as Buffer,
      signature: Buffer.alloc(256, 1),
      signatureV2: Buffer.alloc(256, 2),
      expiresOn: new Date(1_800_000_000_000),
    };
    const senderUuid = "11111111-2222-4333-8444-555555555555";
    const identity: SessionIdentity = {
      mode: "microsoft",
      username: "ChatUser",
      uuid: senderUuid,
      profileId: "11111111222243338444555555555555",
      accessToken: "test-access-token",
      profileKeys,
    };
    const loginPacket = {
      entityId: 1,
      isHardcore: false,
      gameMode: 0,
      previousGameMode: -1,
      worldNames: ["minecraft:overworld"],
      dimensionCodec: nbt.comp({}),
      worldType: "minecraft:overworld",
      worldName: "minecraft:overworld",
      hashedSeed: 0n,
      maxPlayers: 20,
      viewDistance: 10,
      simulationDistance: 10,
      reducedDebugInfo: false,
      enableRespawnScreen: true,
      isDebug: false,
      isFlat: false,
      death: undefined,
      portalCooldown: 0,
    };
    const received = {
      sessions: [] as any[],
      chats: [] as any[],
      acks: [] as any[],
    };
    let transportError: Error | undefined;

    const server = createTcpServer((socket: Socket) => {
      const remote = new mc.Client(true, version);
      remote.on("packet", ((data: any, meta: { state: string; name: string }) => {
        try {
          if (meta.state === "handshaking" && meta.name === "set_protocol") {
            remote.state = protocol.states.LOGIN;
          } else if (meta.state === "login" && meta.name === "login_start") {
            remote.write("encryption_begin", {
              serverId,
              publicKey: serverPublicDer,
              verifyToken,
            });
          } else if (meta.state === "login" && meta.name === "encryption_begin") {
            const sharedSecret = decryptPkcs1(serverKeys.privateKey, data.sharedSecret);
            const decryptedToken = decryptPkcs1(serverKeys.privateKey, data.verifyToken);
            if (!decryptedToken.equals(verifyToken)) {
              transportError = new Error("verify token mismatch");
              socket.destroy();
              return;
            }
            (remote as unknown as { setEncryption(secret: Buffer): void }).setEncryption(
              sharedSecret,
            );
            remote.write("success", { uuid: senderUuid, username: "ChatUser", properties: [] });
            remote.state = protocol.states.PLAY;
            remote.write("login", loginPacket);
          } else if (meta.state === "play" && meta.name === "chat_session_update") {
            received.sessions.push(data);
          } else if (meta.state === "play" && meta.name === "chat_message") {
            received.chats.push(data);
          } else if (meta.state === "play" && meta.name === "message_acknowledgement") {
            received.acks.push(data);
          }
        } catch (error) {
          transportError = error instanceof Error ? error : new Error(String(error));
          socket.destroy();
        }
      }) as NmpPacketHandler);
      remote.on("error", (error) => {
        transportError = error;
      });
      remote.setSocket(socket);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const serverPort = (server.address() as AddressInfo).port;

    const joinCalls: unknown[][] = [];
    const joinServer: SessionJoinClient = {
      join(accessToken, selectedProfile, requestedServerId, sharedSecret, publicKey, callback) {
        joinCalls.push([accessToken, selectedProfile, requestedServerId, sharedSecret, publicKey]);
        callback(null);
      },
    };
    const captures: CaptureRecordInput[] = [];
    const errors: AppError[] = [];
    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version,
      targetHost: "127.0.0.1",
      targetPort: serverPort,
      identity,
      joinServer,
      capture: (record) => captures.push(record),
      onError: (error) => errors.push(error),
    });
    const bound = await proxy.start();
    const client = mc.createClient({
      version,
      host: "127.0.0.1",
      port: bound.port,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);

    try {
      await waitForEvent(client, "playerJoin", 8000);
      await waitUntil(() => received.sessions.length === 1, 5000, "chat session update");
      const session = received.sessions[0];
      expect(BigInt(session.expireTime)).toBe(BigInt(profileKeys.expiresOn!.getTime()));
      expect(Buffer.from(session.publicKey)).toEqual(profileKeys.publicDER!);
      expect(Buffer.from(session.signature)).toEqual(profileKeys.signatureV2!);

      const localChat = (client as unknown as { chat(message: string): void }).chat;
      localChat.call(client, "hello secure");
      await waitUntil(() => received.chats.length === 1, 5000, "signed chat message");
      const chat = received.chats[0];
      expect(chat.message).toBe("hello secure");
      expect(Buffer.isBuffer(chat.signature)).toBe(true);
      const signable = buildChatSignableForTests("sessions", {
        senderUuid,
        sessionUUID: session.sessionUUID as string,
        index: 0,
        message: "hello secure",
        timestamp: BigInt(chat.timestamp),
        salt: BigInt(chat.salt),
      });
      expect(ChatSigner.verifySignature(signable, chat.signature as Buffer, accountPublicKey)).toBe(
        true,
      );

      (client as unknown as { write(name: string, data: unknown): void }).write(
        "message_acknowledgement",
        { count: 1 },
      );
      (client as unknown as { write(name: string, data: unknown): void }).write(
        "chat_session_update",
        {
          sessionUUID: "22222222-2222-4222-8222-222222222222",
          expireTime: BigInt(Date.now() + 100_000),
          publicKey: Buffer.alloc(8, 3),
          signature: Buffer.alloc(8, 4),
        },
      );
      await delay(200);
      expect(received.acks).toHaveLength(0);
      expect(received.sessions).toHaveLength(1);

      const capturedSession = captures.find(
        (record) =>
          record.direction === "outgoing" &&
          record.state === "play" &&
          record.name === "chat_session_update",
      );
      expect(capturedSession?.provenance).toEqual({
        kind: "proxy_generated",
        reason: "chat_session",
      });
      const capturedChat = captures.find(
        (record) =>
          record.direction === "outgoing" &&
          record.state === "play" &&
          record.name === "chat_message",
      );
      expect(capturedChat?.data).toMatchObject({ message: "hello secure" });
      expect(capturedChat?.provenance).toEqual({
        kind: "proxy_rewritten",
        reason: "chat_signing",
      });
      expect(transportError).toBeUndefined();
      expect(errors).toEqual([]);
      expect(joinCalls).toHaveLength(1);
    } finally {
      client.end();
      await proxy.stop();
      server.close();
      await delay(60);
    }
  });

  test("resends safe packets on the live session and refuses control or closed sessions", async () => {
    const harness = await startHarness("1.20.4");
    try {
      const keepAlives: unknown[] = [];
      harness.client.on("packet", ((data: any, meta: { state: string; name: string }) => {
        if (meta.state === "play" && meta.name === "keep_alive") {
          keepAlives.push(data.keepAliveId);
        }
      }) as NmpPacketHandler);

      const serverClient = harness.serverClient as unknown as {
        write(name: string, data: unknown): void;
      };
      serverClient.write("keep_alive", { keepAliveId: 5150n });
      await delay(250);

      const record = harness.captures.find(
        (capture) =>
          capture.direction === "incoming" &&
          capture.state === "play" &&
          capture.name === "keep_alive",
      );
      expect(record).toBeDefined();
      expect(keepAlives).toHaveLength(1);

      const resent = harness.proxy.resend(
        record!.sessionId,
        record!.state,
        record!.direction,
        record!.name,
        record!.raw,
      );
      expect(resent).toEqual({ ok: true });
      await delay(250);
      expect(keepAlives).toHaveLength(2);
      expect(JSON.stringify(keepAlives[1])).toBe(JSON.stringify(keepAlives[0]));

      const control = harness.captures.find((capture) => capture.state === "login");
      const controlResult = harness.proxy.resend(
        control!.sessionId,
        control!.state,
        control!.direction,
        control!.name,
        control!.raw,
      );
      expect(controlResult.ok).toBe(false);
      if (!controlResult.ok) expect(controlResult.reason).toContain("cannot be resent safely");

      const finishConfiguration = harness.captures.find(
        (capture) => capture.state === "configuration" && capture.name === "finish_configuration",
      );
      expect(finishConfiguration).toBeDefined();
      const configResult = harness.proxy.resend(
        finishConfiguration!.sessionId,
        finishConfiguration!.state,
        finishConfiguration!.direction,
        finishConfiguration!.name,
        finishConfiguration!.raw,
      );
      expect(configResult.ok).toBe(false);
      if (!configResult.ok) expect(configResult.reason).toContain("control packets");

      const sessionId = record!.sessionId;
      harness.client.end();
      await delay(250);
      expect(harness.errors).toEqual([]);
      const closed = harness.proxy.resend(sessionId, "play", "incoming", record!.name, record!.raw);
      expect(closed.ok).toBe(false);
      if (!closed.ok) expect(closed.reason).toContain("no longer active");
    } finally {
      await harness.stop();
    }
  });
});

describe("upstream encryption transport", () => {
  test("completes an encrypted login against a local server and calls join-server auth", async () => {
    const version = "1.8.8";
    const keys = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const publicKeyDer = keys.publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const verifyToken = randomBytes(4);
    const joinCalls: unknown[][] = [];
    let encryptedAccepted = false;
    let transportError: Error | undefined;

    const server = createTcpServer((socket: Socket) => {
      const remote = new mc.Client(true, version);
      remote.on("packet", (data: any, meta: { state: string; name: string }) => {
        try {
          if (meta.state === "handshaking" && meta.name === "set_protocol") {
            remote.state = protocol.states.LOGIN;
          } else if (meta.state === "login" && meta.name === "login_start") {
            remote.write("encryption_begin", {
              serverId: "local-test",
              publicKey: publicKeyDer,
              verifyToken,
            });
          } else if (meta.state === "login" && meta.name === "encryption_begin") {
            const sharedSecret = decryptPkcs1(keys.privateKey, data.sharedSecret);
            const decryptedToken = decryptPkcs1(keys.privateKey, data.verifyToken);
            if (!decryptedToken.equals(verifyToken)) {
              transportError = new Error("verify token mismatch");
              socket.destroy();
              return;
            }
            encryptedAccepted = true;
            (remote as unknown as { setEncryption(secret: Buffer): void }).setEncryption(
              sharedSecret,
            );
            remote.write("success", {
              uuid: "11111111-2222-4333-8444-555555555555",
              username: "EncUser",
              properties: [],
            });
            remote.state = protocol.states.PLAY;
            remote.write("keep_alive", { keepAliveId: 31337 });
          }
        } catch (error) {
          transportError = error instanceof Error ? error : new Error(String(error));
          socket.destroy();
        }
      });
      remote.on("error", (error) => {
        transportError = error;
      });
      remote.setSocket(socket);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const serverPort = (server.address() as AddressInfo).port;

    const joinServer: SessionJoinClient = {
      join(accessToken, selectedProfile, serverId, sharedSecret, publicKey, callback) {
        joinCalls.push([accessToken, selectedProfile, serverId, sharedSecret, publicKey]);
        callback(null);
      },
    };

    const proxy = new ProxyServer({
      host: "127.0.0.1",
      port: 0,
      version,
      targetHost: "127.0.0.1",
      targetPort: serverPort,
      identity: {
        mode: "microsoft",
        username: "EncUser",
        uuid: "11111111-2222-4333-8444-555555555555",
        profileId: "11111111222243338444555555555555",
        accessToken: "test-access-token",
      },
      joinServer,
      capture: () => undefined,
      onError: (error) => {
        transportError = new Error(`${error.title}: ${error.message}`);
      },
    });

    const bound = await proxy.start();
    const client = mc.createClient({
      version,
      host: "127.0.0.1",
      port: bound.port,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);

    try {
      const keepAlive = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("encrypted keep-alive timeout")), 6000);
        client.on("packet", ((data: any, meta: { state: string; name: string }) => {
          if (meta.state === "play" && meta.name === "keep_alive") {
            clearTimeout(timer);
            resolve(data.keepAliveId);
          }
        }) as NmpPacketHandler);
      });

      expect(Number(keepAlive)).toBe(31337);
      expect(transportError).toBeUndefined();
      expect(encryptedAccepted).toBe(true);
      expect(joinCalls).toHaveLength(1);
      expect(joinCalls[0]?.[0]).toBe("test-access-token");
      expect(joinCalls[0]?.[1]).toBe("11111111222243338444555555555555");
      expect(joinCalls[0]?.[2]).toBe("local-test");
    } finally {
      client.end();
      await proxy.stop();
      server.close();
      await delay(60);
    }
  });
});
