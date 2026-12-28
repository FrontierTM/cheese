import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_WIKI_URL } from "@shared/contracts/models";
import mc from "minecraft-protocol";
import type { MicrosoftAuthFactory } from "@/main/accounts/AccountService";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import type { SrvRecord, SrvResolver } from "@/main/proxy/targetResolver";
import { delay, getFreePort, makeTempDir, waitForEvent, waitUntil } from "../support/helpers";
import { joinLoopbackClient, registerTestResources } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupApp(options: { authFactory?: MicrosoftAuthFactory; resolveSrv?: SrvResolver } = {}) {
  const root = makeTempDir("app");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const outbound: OutboundMessage[] = [];
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: (message) => outbound.push(message),
    now: () => 1_700_000_000_000,
    authFactory: options.authFactory,
    resolveSrv: options.resolveSrv,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
  });
  return { root, dataDir, downloadsDir, outbound, service };
}

function serverPort(backend: ReturnType<typeof mc.createServer>): number {
  return (
    backend as unknown as { socketServer: { address(): { port: number } } }
  ).socketServer.address().port;
}

async function startBackend(version = "1.20.4") {
  const backend = mc.createServer({
    version,
    "online-mode": false,
    host: "127.0.0.1",
    port: 0,
    keepAlive: false,
    hideErrors: true,
  });
  backend.on("error", () => undefined);
  backend.on("connection", (client) => {
    client.on("set_protocol", (packet: { nextState?: number }) => {
      if (packet?.nextState === 3) {
        (client as unknown as { state: string }).state = "login";
      }
    });
  });
  openBackends.push(backend);
  await waitForEvent(backend, "listening");
  return { backend, port: serverPort(backend) };
}

describe("AppService settings and validation", () => {
  test("bootstraps safe defaults and persists updates, deduplicating invalid selections", () => {
    const { service, dataDir } = setupApp();
    const bootstrap = service.getBootstrap();
    expect(bootstrap.catalog.defaultVersion).toBe("26.1");
    expect(bootstrap.catalog.versions).toContain("1.20.4");
    expect(bootstrap.settings).toMatchObject({
      targetHost: "play.trexmine.com",
      targetPort: 25565,
      listenHost: "127.0.0.1",
      listenPort: 25565,
      version: "26.1",
      forgeFml: "",
      selectedAccountId: null,
    });
    expect(bootstrap.proxy).toEqual({ status: "stopped", sessionActive: false });
    expect({
      ...bootstrap.preferences,
      mcp: { ...bootstrap.preferences.mcp, authToken: "redacted" },
    }).toEqual({
      transferRedirects: "ask",
      chatSigning: "auto",
      logging: {
        fileEnabled: false,
        directory: "",
        format: "text",
        includeDecoded: false,
        maxFileSizeMb: 16,
      },
      ui: { scale: 1, monitorListWidth: null },
      mcp: { enabled: false, port: 3847, authToken: "redacted" },
    });
    expect(bootstrap.preferences.mcp.authToken.length).toBeGreaterThanOrEqual(32);
    expect(bootstrap.mcpStatus).toEqual({
      status: "disabled",
      host: "127.0.0.1",
      port: null,
      url: null,
      lastError: null,
    });

    const updated = service.updateSettings({
      ...bootstrap.settings,
      targetHost: "mc.example.org",
      listenPort: 25566,
      forgeFml: "FML3",
      selectedAccountId: "missing",
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.data.settings.listenPort).toBe(25566);

    const sameDataReload = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
    });
    expect(sameDataReload.getSettings()).toMatchObject({
      targetHost: "mc.example.org",
      listenPort: 25566,
      forgeFml: "FML3",
      selectedAccountId: null,
    });
  });

  test("returns inline-style validation failures before touching the network", async () => {
    const { service } = setupApp();
    service.addOfflineAccount("Tester");
    const settings = service.getSettings();
    const result = await service.startListening({
      ...settings,
      targetHost: "https://not a host",
      targetPort: 70000,
      listenPort: 0,
      spoofUuid: "nope",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("validation_failed");
    }
    expect(service.getProxyState().status).toBe("stopped");
  });

  test("cancels an in-flight start when stopped and blocks account edits while starting", async () => {
    let resolveSrv!: (records: SrvRecord[]) => void;
    const srvLookup = new Promise<SrvRecord[]>((resolve) => {
      resolveSrv = resolve;
    });
    const { service } = setupApp({ resolveSrv: () => srvLookup });
    expect(service.addOfflineAccount("Tester").ok).toBe(true);
    const listenPort = await getFreePort();
    const startPromise = service.startListening({
      ...service.getSettings(),
      targetHost: "mc.example.org",
      listenPort,
    });
    await delay(20);

    const blocked = service.addOfflineAccount("Blocked");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("proxy_running");

    const stopped = await service.stopListening();
    expect(stopped.ok).toBe(true);
    resolveSrv([]);
    const started = await startPromise;
    expect(started.ok).toBe(false);
    if (!started.ok) expect(started.error.code).toBe("start_cancelled");
    expect(service.getProxyState().status).toBe("stopped");
    expect(service.addOfflineAccount("AfterStop").ok).toBe(true);
    await service.dispose();
  });
});

describe("AppService target resolution", () => {
  test("starts with a host:port target entry and ignores the fallback port field", async () => {
    const { service } = setupApp();
    expect(service.addOfflineAccount("Tester").ok).toBe(true);
    const { backend, port: backendPort } = await startBackend("1.20.4");
    const listenPort = await getFreePort();
    service.updateSettings({
      ...service.getSettings(),
      targetHost: `127.0.0.1:${backendPort}`,
      targetPort: 12345,
      listenPort,
      version: "1.20.4",
    });
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.data.proxy.target).toEqual({ host: "127.0.0.1", port: backendPort });

    const playerJoin = waitForEvent(backend, "playerJoin", 8000);
    const client = mc.createClient({
      version: "1.20.4",
      host: "127.0.0.1",
      port: listenPort,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);
    try {
      const [serverClient] = await Promise.all([
        playerJoin,
        waitForEvent(client, "playerJoin", 8000),
      ]);
      expect((serverClient as unknown as { serverPort: number }).serverPort).toBe(backendPort);
    } finally {
      try {
        client.end();
      } catch {
        // already closed
      }
      await service.stopListening();
      await service.dispose();
    }
  });

  test("resolves hostname targets through DNS SRV and falls back to the port field", async () => {
    const { backend, port: backendPort } = await startBackend("1.20.4");
    const queries: string[] = [];
    const { service } = setupApp({
      resolveSrv: async (name) => {
        queries.push(name);
        if (name === "_minecraft._tcp.mc.example.test") {
          return [{ name: "127.0.0.1.", port: backendPort, priority: 10, weight: 5 }];
        }
        throw new Error("ENOTFOUND");
      },
    });
    expect(service.addOfflineAccount("Tester").ok).toBe(true);
    const listenPort = await getFreePort();
    service.updateSettings({
      ...service.getSettings(),
      targetHost: "mc.example.test",
      targetPort: 25565,
      listenPort,
      version: "1.20.4",
    });
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(queries).toEqual(["_minecraft._tcp.mc.example.test"]);
    expect(started.data.proxy.target).toEqual({ host: "127.0.0.1", port: backendPort });

    const playerJoin = waitForEvent(backend, "playerJoin", 8000);
    const client = mc.createClient({
      version: "1.20.4",
      host: "127.0.0.1",
      port: listenPort,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);
    try {
      const [serverClient] = await Promise.all([
        playerJoin,
        waitForEvent(client, "playerJoin", 8000),
      ]);
      expect((serverClient as unknown as { serverHost: string }).serverHost).toBe("127.0.0.1");
    } finally {
      try {
        client.end();
      } catch {
        // already closed
      }
      await service.stopListening();
      await service.dispose();
    }

    const fallback = setupApp({
      resolveSrv: async (name) => {
        queries.push(name);
        throw new Error("ENOTFOUND");
      },
    });
    expect(fallback.service.addOfflineAccount("Tester").ok).toBe(true);
    const fallbackListenPort = await getFreePort();
    fallback.service.updateSettings({
      ...fallback.service.getSettings(),
      targetHost: "fallback.example.test",
      targetPort: backendPort,
      listenPort: fallbackListenPort,
      version: "1.20.4",
    });
    const fallbackStarted = await fallback.service.startListening(fallback.service.getSettings());
    expect(fallbackStarted.ok).toBe(true);
    if (fallbackStarted.ok) {
      expect(queries).toContain("_minecraft._tcp.fallback.example.test");
      expect(fallbackStarted.data.proxy.target).toEqual({
        host: "fallback.example.test",
        port: backendPort,
      });
    }
    await fallback.service.stopListening();
    await fallback.service.dispose();
  });
});

describe("AppService transfer redirects", () => {
  test("prompts for server transfers, remembers Always allow, and auto-approves later transfers", async () => {
    const { service, outbound, dataDir } = setupApp();
    const account = service.addOfflineAccount("Tester");
    expect(account.ok).toBe(true);
    const primary = await startBackend("1.20.5");
    const destination = await startBackend("1.20.5");
    const listenPort = await getFreePort();
    const saved = service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: primary.port,
      listenPort,
      version: "1.20.5",
    });
    expect(saved.ok).toBe(true);
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);

    const client = mc.createClient({
      version: "1.20.5",
      host: "127.0.0.1",
      port: listenPort,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);
    let secondClient: ReturnType<typeof mc.createClient> | undefined;
    const transfers: Array<{ host: string; port: number }> = [];
    client.on("packet", ((data: { host: string; port: number }, meta: { name: string }) => {
      if (meta.name === "transfer") transfers.push(data);
    }) as (data: any, meta: any) => void);

    try {
      const primaryJoin = waitForEvent(primary.backend, "playerJoin", 8000);
      const clientJoin = waitForEvent(client, "playerJoin", 8000);
      const [primaryClient] = await Promise.all([primaryJoin, clientJoin]);

      (primaryClient as unknown as { write(name: string, data: unknown): void }).write("transfer", {
        host: "127.0.0.1",
        port: destination.port,
      });
      await waitUntil(
        () => outbound.some((message) => message.type === "transferRequested"),
        5000,
        "transferRequested message",
      );
      const requested = outbound.find((message) => message.type === "transferRequested");
      if (requested?.type !== "transferRequested") {
        throw new Error("Missing transferRequested message");
      }
      const request = requested.payload;
      expect(request).toMatchObject({
        state: "play",
        host: "127.0.0.1",
        port: destination.port,
        fromHost: "127.0.0.1",
        fromPort: primary.port,
        version: "1.20.5",
      });
      expect(transfers).toHaveLength(0);
      expect(service.getPreferences().transferRedirects).toBe("ask");

      expect(service.respondTransfer(request.id, "maybe").ok).toBe(false);
      expect(service.respondTransfer("missing-request", "allow").ok).toBe(false);

      const answered = service.respondTransfer(request.id, "always_allow");
      expect(answered.ok).toBe(true);
      if (answered.ok) {
        expect(answered.data.preferences.transferRedirects).toBe("allow");
      }
      expect(
        outbound.some(
          (message) =>
            message.type === "transferRequestResolved" &&
            message.payload.requestId === request.id &&
            message.payload.decision === "always_allow",
        ),
      ).toBe(true);
      await waitUntil(() => transfers.length === 1, 5000, "rewritten transfer packet");
      expect(transfers[0]!.port).not.toBe(listenPort);
      expect(transfers[0]!.port).not.toBe(destination.port);

      const reloaded = new AppService({
        dataDir,
        downloadsDir: join(dataDir, "..", "downloads"),
        emit: () => undefined,
      });
      expect(reloaded.getPreferences().transferRedirects).toBe("allow");
      expect(reloaded.getPreferences().chatSigning).toBe("auto");
      expect(reloaded.getBootstrap().preferences.transferRedirects).toBe("allow");

      client.end();
      await delay(250);
      const primaryJoinAgain = waitForEvent(primary.backend, "playerJoin", 8000);
      secondClient = mc.createClient({
        version: "1.20.5",
        host: "127.0.0.1",
        port: listenPort,
        username: "LocalName",
        auth: "offline",
        hideErrors: true,
        keepAlive: false,
      });
      secondClient.on("error", () => undefined);
      const secondTransfers: Array<{ host: string; port: number }> = [];
      secondClient.on("packet", ((data: { host: string; port: number }, meta: { name: string }) => {
        if (meta.name === "transfer") secondTransfers.push(data);
      }) as (data: any, meta: any) => void);
      const [secondBackendClient] = await Promise.all([
        primaryJoinAgain,
        waitForEvent(secondClient, "playerJoin", 8000),
      ]);
      const promptsBefore = outbound.filter(
        (message) => message.type === "transferRequested",
      ).length;
      (secondBackendClient as unknown as { write(name: string, data: unknown): void }).write(
        "transfer",
        { host: "127.0.0.1", port: destination.port },
      );
      await waitUntil(() => secondTransfers.length === 1, 5000, "auto-approved transfer packet");
      expect(outbound.filter((message) => message.type === "transferRequested").length).toBe(
        promptsBefore,
      );
      expect(secondTransfers[0]!.port).not.toBe(listenPort);
    } finally {
      try {
        secondClient?.end();
      } catch {
        // already closed
      }
      try {
        client.end();
      } catch {
        // already closed
      }
      await service.stopListening();
      await service.dispose();
    }
  });
});

describe("AppService proxy lifecycle and packet actions", () => {
  test("starts listening with an offline account, surfaces packets and stops cleanly", async () => {
    const { service, outbound, downloadsDir } = setupApp();
    const account = service.addOfflineAccount("Tester");
    expect(account.ok).toBe(true);
    const { port: backendPort } = await startBackend();
    const listenPort = await getFreePort();
    const settingsSave = service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: backendPort,
      listenPort,
      version: "1.20.4",
      forgeFml: "\\0FML3\\0",
    });
    expect(settingsSave.ok).toBe(true);

    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.data.proxy).toMatchObject({
      status: "listening",
      listen: { host: "127.0.0.1", port: listenPort },
      target: { host: "127.0.0.1", port: backendPort },
      version: "1.20.4",
      account: { username: "Tester", mode: "offline" },
    });

    const duplicateStart = await service.startListening(service.getSettings());
    expect(duplicateStart.ok).toBe(false);

    const backend = openBackends[openBackends.length - 1];
    if (!backend) throw new Error("Backend did not start");
    const { client, serverClient } = await joinLoopbackClient(backend, "1.20.4", listenPort);
    expect((serverClient as unknown as { serverHost: string }).serverHost).toBe(
      "127.0.0.1\u0000FML3\u0000",
    );
    expect(service.getSettings().forgeFml).toBe("FML3");
    (serverClient as unknown as { write(name: string, data: unknown): void }).write("keep_alive", {
      keepAliveId: 4321n,
    });

    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "packetsAdded" &&
            message.payload.packets.some(
              (packet) => packet.state === "play" && packet.name === "keep_alive",
            ),
        ),
      5000,
      "captured play keep_alive",
    );
    expect(service.getProxyState().sessionActive).toBe(true);

    const added = outbound
      .filter((message) => message.type === "packetsAdded")
      .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []));
    const keepAlive = added.find(
      (packet) => packet.state === "play" && packet.name === "keep_alive",
    );
    expect(keepAlive).toBeDefined();
    expect(keepAlive).not.toHaveProperty("dataPreview");

    const previews = service.getPacketPreviews([keepAlive!.id, 999_999, keepAlive!.id]);
    expect(previews.ok).toBe(true);
    if (previews.ok) {
      expect(previews.data.previews).toHaveLength(1);
      expect(previews.data.previews[0]?.id).toBe(keepAlive!.id);
      expect(previews.data.previews[0]?.dataPreview).toContain("4321");
    }
    expect(service.getPacketPreviews([keepAlive!.id, keepAlive!.id])).toEqual(previews);
    const invalidPreviews = service.getPacketPreviews("nope");
    expect(invalidPreviews.ok).toBe(false);
    if (!invalidPreviews.ok) expect(invalidPreviews.error.code).toBe("invalid_packet");
    expect(service.getPacketPreviews([1, "nope"]).ok).toBe(false);
    expect(service.getPacketPreviews(Array.from({ length: 257 }, (_, i) => i + 1)).ok).toBe(false);

    const detail = service.getPacketDetail(keepAlive!.id);
    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect(detail.data.detail?.preview.json).toContain("4321");
      expect(detail.data.detail?.preview.hexDump.length).toBeGreaterThan(0);
    }

    const fieldMap = service.getPacketFieldMap(keepAlive!.id);
    expect(fieldMap.ok).toBe(true);
    if (fieldMap.ok) {
      expect(fieldMap.data.fieldMap?.header).toEqual({ start: 0, end: 1 });
      expect(fieldMap.data.fieldMap?.spans).toContainEqual({
        path: ["keepAliveId"],
        start: 1,
        end: keepAlive!.length,
      });
    }
    const missingFieldMap = service.getPacketFieldMap(999_999);
    expect(missingFieldMap.ok).toBe(false);
    if (!missingFieldMap.ok) expect(missingFieldMap.error.code).toBe("packet_not_found");
    const invalidFieldMap = service.getPacketFieldMap("nope");
    expect(invalidFieldMap.ok).toBe(false);
    if (!invalidFieldMap.ok) expect(invalidFieldMap.error.code).toBe("invalid_packet");

    const wikiTarget = service.getPacketWikiTarget(keepAlive!.id);
    expect(wikiTarget.ok).toBe(true);
    if (wikiTarget.ok) {
      expect(wikiTarget.data.target).toMatchObject({
        version: "1.20.4",
        protocol: 765,
        state: "play",
        direction: "incoming",
        bound: "clientbound",
        packetName: "keep_alive",
        anchor: "Clientbound_Keep_Alive_(play)",
        heading: "Clientbound Keep Alive (play)",
        match: "exact",
        pageVersion: "1.20.4",
        pageProtocol: 765,
        pageRevision: 2773269,
        archived: true,
        pageMatchesVersion: true,
        newerThanWiki: false,
        note: "",
      });
      expect(wikiTarget.data.target.pageUrl).toBe(`${DEFAULT_WIKI_URL}?oldid=2773269`);
      expect(wikiTarget.data.target.url).toEndWith("?oldid=2773269#Clientbound_Keep_Alive_(play)");
    }
    const missingWikiTarget = service.getPacketWikiTarget(999_999);
    expect(missingWikiTarget.ok).toBe(false);
    if (!missingWikiTarget.ok) expect(missingWikiTarget.error.code).toBe("packet_not_found");
    const invalidWikiTarget = service.getPacketWikiTarget("nope");
    expect(invalidWikiTarget.ok).toBe(false);
    if (!invalidWikiTarget.ok) expect(invalidWikiTarget.error.code).toBe("invalid_packet");

    const saved = await service.savePacket(keepAlive!.id);
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.data.path.startsWith(join(downloadsDir, "Cheese"))).toBe(true);
      expect(existsSync(saved.data.path)).toBe(true);
      const document = JSON.parse(readFileSync(saved.data.path, "utf8")) as Record<string, any>;
      expect(document.format).toBe("cheese-packet@1");
      expect(document.packet.name).toBe("keep_alive");
      expect(document.packet.provenance).toEqual({ kind: "relayed" });
      expect(document.packet.length).toBe(keepAlive!.length);
      expect(document.rawHex.length).toBe(keepAlive!.length * 2);
    }

    const savedAgain = await service.savePacket(keepAlive!.id);
    expect(savedAgain.ok).toBe(true);
    if (saved.ok && savedAgain.ok) {
      expect(savedAgain.data.filename).not.toBe(saved.data.filename);
      expect(savedAgain.data.filename).toContain("-2.json");
    }

    const resent = service.resendPacket(keepAlive!.id);
    expect(resent).toEqual({ ok: true, data: { resent: true } });

    const cleared = service.clearPackets();
    expect(cleared.ok && cleared.data.cleared).toBeGreaterThan(0);
    expect(
      outbound.some(
        (message) => message.type === "packetsRemoved" && message.payload.reason === "cleared",
      ),
    ).toBe(true);
    expect(service.getPacketDetail(keepAlive!.id)).toEqual({ ok: true, data: { detail: null } });

    client.end();
    const stopped = await service.stopListening();
    expect(stopped.ok).toBe(true);
    expect(service.getProxyState()).toEqual({ status: "stopped", sessionActive: false });
    expect(outbound.at(-1)?.type).toBe("proxyStateChanged");

    const afterStop = service.resendPacket(keepAlive!.id);
    expect(afterStop.ok).toBe(false);
    if (!afterStop.ok) expect(afterStop.error.code).toBe("packet_not_found");
  });

  test("serves full JSON on demand for a truncated packet preview", async () => {
    const { service, outbound } = setupApp();
    const account = service.addOfflineAccount("Tester");
    if (!account.ok) throw new Error("account setup failed");
    const { port: backendPort } = await startBackend("26.1");
    const listenPort = await getFreePort();

    service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: backendPort,
      listenPort,
      version: "26.1",
    });
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const backend = openBackends[openBackends.length - 1];
    if (!backend) throw new Error("Backend did not start");
    const { client } = await joinLoopbackClient(backend, "26.1", listenPort);

    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "packetsAdded" &&
            message.payload.packets.some(
              (packet) => packet.name === "registry_data" && packet.length > 5000,
            ),
        ),
      8000,
      "large registry_data packet",
    );

    const captured = outbound
      .filter((message) => message.type === "packetsAdded")
      .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []));
    const largePacket = captured.find(
      (packet) => packet.name === "registry_data" && packet.length > 5000,
    );
    expect(largePacket).toBeDefined();

    const detail = service.getPacketDetail(largePacket!.id);
    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect(detail.data.detail?.preview.jsonTruncated).toBe(true);
      expect(() => JSON.parse(detail.data.detail?.preview.json ?? "")).toThrow();
    }

    const full = service.getPacketFullJson(largePacket!.id);
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.data.length).toBeGreaterThan(64 * 1024);
      expect(full.data.json.length).toBe(full.data.length);
      const parsed = JSON.parse(full.data.json) as Record<string, unknown>;
      expect(typeof parsed).toBe("object");
      expect(parsed).not.toBeNull();
    }

    const missing = service.getPacketFullJson(999_999);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("packet_not_found");

    const fullHex = service.getPacketFullHex(largePacket!.id);
    expect(fullHex.ok).toBe(true);
    if (fullHex.ok) {
      expect(fullHex.data.byteLength).toBe(largePacket!.length);
      expect(fullHex.data.rawHex).toHaveLength(largePacket!.length * 2);
      expect(fullHex.data.hexDump.split("\n")).toHaveLength(Math.ceil(largePacket!.length / 16));
    }

    const missingHex = service.getPacketFullHex(999_999);
    expect(missingHex.ok).toBe(false);
    if (!missingHex.ok) expect(missingHex.error.code).toBe("packet_not_found");

    client.end();
    await service.stopListening();
  });

  test("reports bind failures and keeps account deletion disabled while listening", async () => {
    const { service, outbound } = setupApp();
    const account = service.addOfflineAccount("Tester");
    if (!account.ok) throw new Error("account setup failed");
    const { port: backendPort } = await startBackend();
    const listenPort = await getFreePort();

    const blocker = await startBackend();
    const occupied = service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: backendPort,
      listenPort: serverPort(blocker.backend),
      version: "1.20.4",
    });
    expect(occupied.ok).toBe(true);
    const bindFailure = await service.startListening(service.getSettings());
    expect(bindFailure.ok).toBe(false);
    if (!bindFailure.ok) expect(bindFailure.error.code).toBe("port_in_use");
    expect(outbound.some((message) => message.type === "errorOccurred")).toBe(false);

    service.updateSettings({
      ...service.getSettings(),
      listenPort,
    });
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    const deleteWhileListening = await service.deleteAccount(account.data.account.id);
    expect(deleteWhileListening.ok).toBe(false);
    if (!deleteWhileListening.ok) expect(deleteWhileListening.error.code).toBe("proxy_running");

    await service.stopListening();
    const deleted = await service.deleteAccount(account.data.account.id);
    expect(deleted.ok).toBe(true);
    expect(service.getAccounts()).toHaveLength(0);
    expect(service.getSettings().selectedAccountId).toBeNull();
  });
});

describe("AppService Microsoft accounts", () => {
  const PROFILE = { id: "069a79f444e94726a5befca90e38aaf5", name: "Notch" };

  test("signs in, saves the selected Microsoft account and logs into the backend with it", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken(options) {
        if (options.fetchCertificates) {
          return Promise.resolve({ token: "live-token", profile: PROFILE });
        }
        onCode({
          userCode: "MS-CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.resolve({ token: "live-token", profile: PROFILE });
      },
    });

    const { service, outbound } = setupApp({ authFactory: factory });
    const flow = await service.startMicrosoftSignIn();
    expect(flow.ok).toBe(true);
    if (!flow.ok) return;
    expect(flow.data.userCode).toBe("MS-CODE");

    await waitUntil(
      () => outbound.some((message) => message.type === "microsoftAuthUpdated"),
      2000,
      "Microsoft auth update",
    );
    const update = outbound.find((message) => message.type === "microsoftAuthUpdated");
    expect(update?.type === "microsoftAuthUpdated" && update.payload.state).toBe("success");

    const saved = service.microsoftAuthSave(flow.data.flowId);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.account).toMatchObject({
      mode: "microsoft",
      username: "Notch",
      uuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5",
    });
    expect(saved.data.settings.selectedAccountId).toBe(saved.data.account.id);

    const { backend, port: backendPort } = await startBackend();
    const listenPort = await getFreePort();
    service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: backendPort,
      listenPort,
      version: "1.20.4",
    });
    const started = await service.startListening(service.getSettings());
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.data.proxy.account).toMatchObject({ username: "Notch", mode: "microsoft" });

    const backendJoin = waitForEvent(backend, "playerJoin", 8000);
    const client = mc.createClient({
      version: "1.20.4",
      host: "127.0.0.1",
      port: listenPort,
      username: "LocalName",
      auth: "offline",
      hideErrors: true,
      keepAlive: false,
    });
    client.on("error", () => undefined);
    const clientJoin = waitForEvent(client, "playerJoin", 8000);
    const [serverClient] = await Promise.all([backendJoin, clientJoin]);
    expect((serverClient as unknown as { username: string }).username).toBe("Notch");

    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "packetsAdded" &&
            message.payload.packets.some(
              (packet) => packet.direction === "outgoing" && packet.name === "login_start",
            ),
        ),
      5000,
      "Microsoft login start capture",
    );
    const loginStart = outbound
      .filter((message) => message.type === "packetsAdded")
      .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []))
      .find((packet) => packet.direction === "outgoing" && packet.name === "login_start");
    const detail = service.getPacketDetail(loginStart!.id);
    if (detail.ok) {
      expect(detail.data.detail?.preview.json).toContain('"username": "Notch"');
    }

    client.end();
    await service.stopListening();

    const cancelledOrDeleted = await service.deleteAccount(saved.data.account.id);
    expect(cancelledOrDeleted.ok).toBe(true);

    const cancelFlow = await service.microsoftAuthCancel(flow.data.flowId);
    expect(cancelFlow).toEqual({ ok: true, data: { cancelled: true } });
  });

  test("reports a friendly failure when a Microsoft account session has expired", async () => {
    const factory: MicrosoftAuthFactory = (_flowId, _cacheDir, onCode) => ({
      getMinecraftJavaToken(options) {
        if (options.fetchCertificates) {
          return Promise.reject(new Error("refresh token expired"));
        }
        onCode({
          userCode: "MS-CODE",
          verificationUri: "https://microsoft.com/devicelogin",
          expiresInSeconds: 900,
        });
        return Promise.resolve({ token: "t", profile: PROFILE });
      },
    });
    const { service, outbound } = setupApp({ authFactory: factory });
    const flow = await service.startMicrosoftSignIn();
    if (!flow.ok) throw new Error("flow failed to start");
    await waitUntil(() => outbound.some((message) => message.type === "microsoftAuthUpdated"));
    const saved = service.microsoftAuthSave(flow.data.flowId);
    if (!saved.ok) throw new Error("save failed");

    const listenPort = await getFreePort();
    service.updateSettings({
      ...service.getSettings(),
      targetHost: "127.0.0.1",
      targetPort: 25565,
      listenPort,
      version: "1.20.4",
    });
    const result = await service.startListening(service.getSettings());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("microsoft_sign_in_expired");
      expect(result.error.message).toContain("expired");
      expect(result.error.message).not.toContain("live-token");
    }
    expect(service.getProxyState().status).toBe("stopped");
  });
});
