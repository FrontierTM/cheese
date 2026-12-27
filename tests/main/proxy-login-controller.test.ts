import { describe, expect, test } from "bun:test";
import type { PacketProvenance, ProtocolState } from "@shared/contracts/models";
import type { ProtocolClient } from "@/main/protocol/catalog";
import {
  ProxyLoginController,
  type ProxyLoginHost,
} from "@/main/proxy/controllers/ProxyLoginController";

function fakeClient(label: string, writes: string[]): ProtocolClient {
  return {
    writeRaw: (raw: Buffer) => writes.push(`${label}:${raw.toString("hex")}`),
    compressionThreshold: -1,
  } as unknown as ProtocolClient;
}

function setup(
  overrides: Partial<ProxyLoginHost> & {
    version?: string;
    spoofUuid?: string;
    localWrites?: string[];
    upstreamWrites?: string[];
  } = {},
) {
  const events: string[] = [];
  const localWrites = overrides.localWrites ?? [];
  const upstreamWrites = overrides.upstreamWrites ?? [];
  const captured: Array<{
    direction: string;
    state: string;
    name: string;
    raw: Buffer;
    data: unknown;
    provenance?: PacketProvenance;
  }> = [];
  const local = fakeClient("local", localWrites);
  const upstream = fakeClient("upstream", upstreamWrites);
  let upstreamState: ProtocolState = "login";
  const host: ProxyLoginHost = {
    version: overrides.version ?? "1.20.4",
    identity: {
      mode: "offline",
      username: "Steve",
      uuid: "00000000-0000-0000-0000-000000000001",
    },
    effectiveUuid: overrides.effectiveUuid ?? "00000000-0000-0000-0000-000000000001",
    spoofUuid: overrides.spoofUuid,
    upstream: () => (overrides.upstream ? overrides.upstream() : upstream),
    local: () => local,
    upstreamState: () => upstreamState,
    isStopping: () => false,
    serializeOn: (_client, name, params) => Buffer.from(`${name}:${String(params.uuid ?? "")}`),
    forwardToLocal: (_raw, state, name, data) =>
      events.push(`forward:${state}:${name}:${String((data as { x?: number }).x ?? "")}`),
    capture: (direction, state, name, raw, data, provenance) => {
      captured.push({ direction, state, name, raw, data, provenance });
      events.push(`capture:${direction}:${state}:${name}`);
    },
    writeLocal: (raw) => local.writeRaw(raw),
    writeUpstream: (raw) => upstream.writeRaw(raw),
    setUpstreamState: (state) => {
      upstreamState = state;
      events.push(`upstreamState:${state}`);
    },
    setLocalState: (state) => events.push(`localState:${state}`),
    setAwaitingLocalConfigAck: (awaiting) => events.push(`awaitingAck:${awaiting}`),
    setUpstreamEncrypted: () => events.push("upstreamEncrypted"),
    setChatServerIdentity: (serverUuid) => events.push(`chatServerIdentity:${serverUuid}`),
    scheduleShutdown: (delayMs) => events.push(`shutdown:${delayMs}`),
    reportError: (error) => events.push(`error:${error.code}`),
    kickLocal: (message) => events.push(`kick:${message}`),
    ...overrides,
  };
  return {
    controller: new ProxyLoginController(host),
    events,
    captured,
    localWrites,
    upstreamWrites,
    localClient: local as unknown as { compressionThreshold: number },
    upstreamClient: upstream as unknown as { compressionThreshold: number },
  };
}

describe("ProxyLoginController", () => {
  test("forwards ordinary login packets to the local client", () => {
    const { controller, events } = setup();
    controller.handlePacket("custom_query", { x: 7 }, Buffer.from([1]));
    expect(events).toEqual(["forward:login:custom_query:7"]);
  });

  test("forwards disconnect packets and schedules shutdown", () => {
    const { controller, events } = setup();
    controller.handlePacket("disconnect", { reason: "bye" }, Buffer.from([1]));
    expect(events).toEqual(["forward:login:disconnect:", "shutdown:180"]);
  });

  test("applies compression to both legs and captures the packet", () => {
    const { controller, events, captured, localWrites, localClient, upstreamClient } = setup();
    controller.handlePacket("compress", { threshold: 256 }, Buffer.from([2]));
    expect(events).toEqual(["capture:incoming:login:compress"]);
    expect(localWrites).toEqual(["local:02"]);
    expect(localClient.compressionThreshold).toBe(256);
    expect(upstreamClient.compressionThreshold).toBe(256);
    expect(captured[0]).toMatchObject({ direction: "incoming", name: "compress" });
  });

  test("transitions directly to play on versions without configuration state", () => {
    const { controller, events } = setup({
      version: "1.19.4",
      localWrites: [],
    });
    const raw = Buffer.from([3]);
    controller.handlePacket("success", { uuid: "old" }, raw);
    expect(events).toEqual([
      "chatServerIdentity:old",
      "capture:incoming:login:success",
      "upstreamState:play",
      "localState:play",
    ]);
  });

  test("rewrites spoofed login success and acknowledges configuration state", () => {
    const { controller, events, captured } = setup({
      version: "1.20.4",
      spoofUuid: "abc",
      effectiveUuid: "abc",
    });
    controller.handlePacket("success", { uuid: "old" }, Buffer.from([4]));
    expect(events).toEqual([
      "chatServerIdentity:old",
      "capture:incoming:login:success",
      "capture:outgoing:login:login_acknowledged",
      "upstreamState:configuration",
      "awaitingAck:true",
    ]);
    expect(captured[0]?.raw.toString("utf8")).toBe("success:abc");
    expect(captured[0]?.provenance).toEqual({ kind: "proxy_rewritten", reason: "spoofed_uuid" });
    expect(captured[1]?.raw.toString("utf8")).toBe("login_acknowledged:");
  });

  test("reports a missing login UUID as unknown server identity", () => {
    const { controller, events } = setup({ version: "1.19.4" });
    controller.handlePacket("success", {}, Buffer.from([5]));
    expect(events).toEqual([
      "chatServerIdentity:undefined",
      "capture:incoming:login:success",
      "upstreamState:play",
      "localState:play",
    ]);
  });
});
