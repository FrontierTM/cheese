import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { AppError } from "@shared/contracts/models";
import { formatInterceptJson, type InterceptConfig } from "@shared/intercept";
import { InterceptBroker } from "@/main/intercept/InterceptBroker";
import { InterceptService } from "@/main/intercept/InterceptService";
import { type SerializePacketInput, serializePacket } from "@/main/protocol/packetSerialize";
import type {
  CaptureRecordInput,
  PacketGateDecision,
  PacketGateInput,
} from "@/main/proxy/controllers/proxySessionTypes";
import { ProxyServer } from "@/main/proxy/ProxyServer";
import { resolveOfflineIdentity } from "@/main/proxy/ProxySession";
import { delay, makeTempDir, waitUntil } from "../support/helpers";
import {
  joinLoopbackClient,
  registerTestResources,
  startMockBackend,
} from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function chatData(command: string, timestamp: bigint = 1n): Record<string, unknown> {
  return {
    command,
    timestamp,
    salt: 0n,
    argumentSignatures: [],
    messageCount: 0,
    acknowledged: Buffer.alloc(3),
  };
}

function gateInput(overrides: Partial<PacketGateInput> = {}): PacketGateInput {
  return {
    version: "1.20.4",
    state: "play",
    direction: "outgoing",
    name: "chat_command",
    packetId: 0x04,
    data: chatData("hello"),
    raw: Buffer.from("040568656c6c6f", "hex"),
    timestamp: 1000,
    ...overrides,
  };
}

function chatConfig(overrides: Partial<InterceptConfig> = {}): InterceptConfig {
  return {
    enabled: true,
    rules: [
      {
        id: "rule-chat",
        name: "Chat commands",
        description: "",
        enabled: true,
        direction: "outgoing",
        state: "play",
        patterns: ["chat_command"],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    ...overrides,
  };
}

function fakeEncoder(encoded: SerializePacketInput[]): (input: SerializePacketInput) => Buffer {
  return (input) => {
    encoded.push(input);
    return Buffer.from(formatInterceptJson(input.data), "utf8");
  };
}

function isThenable(value: unknown): value is Promise<PacketGateDecision> {
  return typeof (value as { then?: unknown } | null)?.then === "function";
}

describe("InterceptBroker queue", () => {
  test("fast-paths non-matching packets and holds everything behind a paused match", async () => {
    const encoded: SerializePacketInput[] = [];
    const changes: number[] = [];
    const broker = new InterceptBroker({
      config: chatConfig(),
      encodePacket: fakeEncoder(encoded),
      onChanged: () => changes.push(changes.length + 1),
    });

    const bypass = broker.gate(gateInput({ name: "keep_alive" }));
    expect(isThenable(bypass)).toBe(false);
    expect(bypass).toEqual({ action: "allow" });
    expect(broker.snapshot().queue).toEqual([]);

    const first = broker.gate(gateInput({ data: chatData("one") }));
    if (!isThenable(first)) throw new Error("expected matching packet to pause");
    const pausedSnapshot = broker.snapshot();
    expect(pausedSnapshot.pausedId).not.toBeNull();
    expect(pausedSnapshot.queue).toHaveLength(1);
    expect(pausedSnapshot.queue[0]).toMatchObject({ status: "paused", name: "chat_command" });

    const second = broker.gate(gateInput({ name: "keep_alive", raw: Buffer.from("aa", "hex") }));
    const third = broker.gate(gateInput({ data: chatData("three", 3n) }));
    const fourth = broker.gate(gateInput({ name: "set_time", raw: Buffer.from("bb", "hex") }));
    if (!isThenable(second) || !isThenable(third) || !isThenable(fourth)) {
      throw new Error("expected held packets to wait in the queue");
    }

    const held = broker.snapshot();
    expect(held.queue.map((item) => [item.name, item.status])).toEqual([
      ["chat_command", "paused"],
      ["keep_alive", "queued"],
      ["chat_command", "queued"],
      ["set_time", "queued"],
    ]);
    const pausedId = held.pausedId!;
    const secondId = held.queue[1]!.id;
    const thirdId = held.queue[2]!.id;
    const fourthId = held.queue[3]!.id;

    const detail = broker.getPausedPacket(pausedId);
    expect(detail).toMatchObject({
      id: pausedId,
      name: "chat_command",
      rawHex: "040568656c6c6f",
    });
    expect(detail?.json).toContain('"one"');
    expect(broker.getPausedPacket(secondId)).toBeNull();

    const settled: string[] = [];
    void first.then((decision) => settled.push(`first:${decision.action}`));
    void second.then((decision) => settled.push(`second:${decision.action}`));
    void third.then((decision) => settled.push(`third:${decision.action}`));
    void fourth.then((decision) => settled.push(`fourth:${decision.action}`));

    const forward = broker.forward(pausedId, formatInterceptJson(chatData("two", 2n)));
    expect(forward).toEqual({ ok: true });
    await delay(0);
    expect(settled).toEqual(["first:replace", "second:allow"]);
    expect(encoded).toHaveLength(1);
    expect(encoded[0]).toMatchObject({ name: "chat_command", data: { command: "two" } });
    expect(encoded[0]!.data.timestamp as bigint).toBe(2n);

    const next = broker.snapshot();
    expect(next.pausedId).toBe(thirdId);
    expect(next.queue.map((item) => [item.id, item.status])).toEqual([
      [thirdId, "paused"],
      [fourthId, "queued"],
    ]);

    expect(broker.forward(thirdId)).toEqual({ ok: true });
    await delay(0);
    expect(settled).toEqual(["first:replace", "second:allow", "third:allow", "fourth:allow"]);
    expect(broker.snapshot()).toMatchObject({ queue: [], pausedId: null });
    expect(changes.length).toBeGreaterThan(0);
  });

  test("keeps the packet paused on invalid JSON or encoding errors", async () => {
    const broker = new InterceptBroker({
      config: chatConfig(),
      encodePacket: () => {
        throw new Error("codec exploded");
      },
      onChanged: () => {},
    });
    const pending = broker.gate(gateInput());
    const pausedId = broker.snapshot().pausedId!;

    expect(broker.forward(pausedId, "{")).toMatchObject({ ok: false });
    expect(broker.forward(pausedId, "[]")).toMatchObject({ ok: false });
    expect(broker.forward(pausedId, "null")).toMatchObject({ ok: false });

    // Formatting-only changes canonicalize to the original JSON and forward raw bytes.
    const reformatted = formatInterceptJson(chatData("hello"));
    expect(broker.forward(pausedId, reformatted)).toEqual({ ok: true });
    await expect(pending).resolves.toEqual({ action: "allow" });

    const second = broker.gate(gateInput());
    const secondId = broker.snapshot().pausedId!;
    const encodedError = broker.forward(secondId, formatInterceptJson(chatData("changed")));
    expect(encodedError).toMatchObject({ ok: false });
    if (!encodedError.ok) expect(encodedError.error).toContain("codec exploded");
    expect(broker.snapshot().pausedId).toBe(secondId);
    expect(broker.forward(secondId)).toEqual({ ok: true });
    await expect(second).resolves.toEqual({ action: "allow" });
  });

  test("rejects invalid syntax on edited JSON and allows unsafe bypass", async () => {
    const encoded: SerializePacketInput[] = [];
    const broker = new InterceptBroker({
      config: chatConfig(),
      encodePacket: fakeEncoder(encoded),
      onChanged: () => {},
    });
    const pending = broker.gate(gateInput());
    const id = broker.snapshot().pausedId!;
    const invalidEdit = JSON.stringify({ command: "two" });
    const rejected = broker.forward(id, invalidEdit);
    expect(rejected).toMatchObject({ ok: false, code: "invalid_packet_syntax" });
    if (!rejected.ok) expect(rejected.error).toContain("salt");
    expect(broker.snapshot().pausedId).toBe(id);
    expect(encoded).toHaveLength(0);

    expect(broker.forward(id, invalidEdit, true)).toEqual({ ok: true });
    const decision = await pending;
    expect(decision.action).toBe("replace");
    if (decision.action === "replace") {
      expect(decision.data).toEqual({ command: "two" });
    }
    expect(encoded).toHaveLength(1);
    expect(encoded[0]?.data).toEqual({ command: "two" });
  });

  test("normalizes plain edits in BigInt/byte fields before encoding", async () => {
    const encoded: SerializePacketInput[] = [];
    const broker = new InterceptBroker({
      config: chatConfig(),
      encodePacket: fakeEncoder(encoded),
      onChanged: () => {},
    });
    const pending = broker.gate(gateInput());
    const id = broker.snapshot().pausedId!;
    expect(
      broker.forward(
        id,
        JSON.stringify({
          command: "two",
          timestamp: "2",
          salt: "3",
          argumentSignatures: [],
          messageCount: 4,
          acknowledged: "0a0b0c",
        }),
      ),
    ).toEqual({ ok: true });
    const decision = await pending;
    expect(decision.action).toBe("replace");
    if (decision.action === "replace") {
      expect(decision.data).toEqual({
        command: "two",
        timestamp: 2n,
        salt: 3n,
        argumentSignatures: [],
        messageCount: 4,
        acknowledged: Buffer.from([0x0a, 0x0b, 0x0c]),
      });
    }
    expect(encoded[0]?.data.timestamp).toBe(2n);
    expect(encoded[0]?.data.salt).toBe(3n);
    expect(encoded[0]?.data.acknowledged).toEqual(Buffer.from([0x0a, 0x0b, 0x0c]));
  });

  test("drops, flushes on disable, and unwinds on reset", async () => {
    let config = chatConfig();
    const broker = new InterceptBroker({
      config,
      encodePacket: () => Buffer.from([1]),
      onChanged: () => {},
    });

    const dropped = broker.gate(gateInput({ data: chatData("drop") }));
    const droppedId = broker.snapshot().pausedId!;
    expect(broker.drop(droppedId)).toEqual({ ok: true });
    await expect(dropped).resolves.toEqual({ action: "drop" });
    expect(broker.drop(droppedId)).toMatchObject({ ok: false });

    const a = broker.gate(gateInput({ data: chatData("a") }));
    const b = broker.gate(gateInput({ name: "keep_alive" }));
    const c = broker.gate(gateInput({ data: chatData("c") }));
    expect(broker.snapshot().queue).toHaveLength(3);
    config = { ...config, enabled: false };
    broker.setConfig(config);
    await expect(Promise.all([a, b, c])).resolves.toEqual([
      { action: "allow" },
      { action: "allow" },
      { action: "allow" },
    ]);
    expect(broker.snapshot().queue).toEqual([]);

    broker.setConfig(chatConfig());
    const f = broker.gate(gateInput({ data: chatData("f") }));
    const g = broker.gate(gateInput({ name: "set_time" }));
    broker.reset();
    await expect(Promise.all([f, g])).resolves.toEqual([{ action: "drop" }, { action: "drop" }]);
    expect(broker.snapshot().queue).toEqual([]);
  });

  test("caps the held queue and reports queue metadata", () => {
    const broker = new InterceptBroker({
      config: chatConfig(),
      encodePacket: () => Buffer.from([1]),
      onChanged: () => {},
    });
    void broker.gate(gateInput({ data: chatData("pause") }));
    const overflow = broker.gate(gateInput({ name: "keep_alive" }));
    // Filling to the cap happens synchronously; packets beyond it are dropped.
    for (let index = 2; index < 2_000; index += 1) {
      void broker.gate(gateInput({ name: "keep_alive", timestamp: index }));
    }
    expect(broker.snapshot().queue).toHaveLength(2_000);
    expect(overflow).not.toEqual({ action: "drop" });
    expect(broker.gate(gateInput({ name: "keep_alive" }))).toEqual({ action: "drop" });
    broker.dispose();
  });
});

function makeService(dataDir?: string) {
  const root = dataDir ? null : makeTempDir("intercept");
  if (root) cleanups.push(root);
  const dir = dataDir ?? join(root!, "data");
  const snapshots: ReturnType<InterceptService["snapshot"]>[] = [];
  let clock = 1_700_000_000_000;
  const service = new InterceptService({
    dataDir: dir,
    now: () => (clock += 10),
    onChanged: (snapshot) => snapshots.push(snapshot),
    notifyDelayMs: 0,
  });
  return { service, snapshots, dataDir: dir };
}

function keepAliveInput(id = 9n): PacketGateInput {
  return {
    version: "1.20.4",
    state: "play",
    direction: "incoming",
    name: "keep_alive",
    packetId: 0x26,
    data: { keepAliveId: id },
    raw: serializePacket({
      version: "1.20.4",
      state: "play",
      direction: "incoming",
      name: "keep_alive",
      data: { keepAliveId: id },
    }),
    timestamp: 500,
  };
}

describe("InterceptService CRUD and persistence", () => {
  test("saves, toggles, validates, and reloads pause rules", () => {
    const { service, dataDir } = makeService();
    const initial = service.snapshot();
    expect(initial.config.enabled).toBe(false);
    expect(initial.config.rules).toHaveLength(1);
    expect(initial.config).not.toHaveProperty("script");

    expect(service.setEnabled("yes")).toMatchObject({ ok: false });
    const enabled = service.setEnabled(true);
    expect(enabled.ok).toBe(true);
    if (enabled.ok) expect(enabled.data.snapshot.config.enabled).toBe(true);

    const badRule = service.saveRule({
      name: "",
      description: "",
      enabled: true,
      direction: "both",
      state: "any",
      patterns: ["*"],
    });
    expect(badRule.ok).toBe(false);
    if (!badRule.ok) expect(badRule.error.code).toBe("invalid_intercept_rule");

    const created = service.saveRule({
      name: "  Chat ",
      description: "chat traffic",
      enabled: true,
      direction: "outgoing",
      state: "play",
      patterns: ["*chat*", "chat_command"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const ruleId = created.data.rule.id;
    expect(ruleId).toStartWith("rule-");
    expect(created.data.rule).toMatchObject({ name: "Chat", patterns: ["*chat*", "chat_command"] });

    const updated = service.saveRule(
      {
        name: "Chat v2",
        description: "",
        enabled: true,
        direction: "both",
        state: "any",
        patterns: ["*chat*"],
      },
      ruleId,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.rule).toMatchObject({ id: ruleId, name: "Chat v2", direction: "both" });
      expect(updated.data.rule.createdAt).toBe(created.data.rule.createdAt);
    }
    expect(service.saveRule({ ...created.data.rule, name: "x" }, "missing")).toMatchObject({
      ok: false,
    });

    const toggled = service.setRuleEnabled(ruleId, false);
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.data.snapshot.config.rules.find((rule) => rule.id === ruleId)?.enabled).toBe(
        false,
      );
    }
    expect(service.setRuleEnabled(ruleId, "yes")).toMatchObject({ ok: false });
    expect(service.deleteRule(ruleId).ok).toBe(true);
    expect(service.deleteRule(ruleId)).toMatchObject({ ok: false });

    const reloaded = makeService(dataDir);
    expect(reloaded.service.snapshot().config).toEqual({ enabled: true, rules: expect.any(Array) });
    expect(reloaded.service.snapshot().config.rules).toHaveLength(1);
    reloaded.service.dispose();
    service.dispose();
  });

  test("pauses matching packets, edits JSON with the real codec, and advances", async () => {
    const { service, snapshots } = makeService();
    service.setRuleEnabled(service.snapshot().config.rules[0]!.id, false);
    service.saveRule({
      name: "Keep alive",
      description: "",
      enabled: true,
      direction: "incoming",
      state: "play",
      patterns: ["keep_alive"],
    });
    service.setEnabled(true);

    const first = service.gate(keepAliveInput(9n));
    const second = service.gate(keepAliveInput(10n));
    const third = service.gate({ ...keepAliveInput(11n), name: "set_time", data: { time: 1n } });
    expect(isThenable(first) && isThenable(second) && isThenable(third)).toBe(true);

    const snapshot = service.snapshot();
    expect(snapshot.queue.map((item) => [item.name, item.status])).toEqual([
      ["keep_alive", "paused"],
      ["keep_alive", "queued"],
      ["set_time", "queued"],
    ]);
    const pausedId = snapshot.pausedId!;

    const detail = service.getPausedPacket(pausedId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.data.packet.rawHex).toBe(keepAliveInput(9n).raw.toString("hex"));
    expect(detail.data.packet.json).toContain('"v": "9"');
    expect(service.getPausedPacket("missing")).toMatchObject({ ok: false });

    const invalidEdit = service.forwardPacket(pausedId, "{");
    expect(invalidEdit.ok).toBe(false);
    if (!invalidEdit.ok) expect(invalidEdit.error.code).toBe("intercept_forward_failed");
    expect(service.snapshot().pausedId).toBe(pausedId);

    const invalidSyntax = service.forwardPacket(pausedId, '{"missing":true}');
    expect(invalidSyntax.ok).toBe(false);
    if (!invalidSyntax.ok) expect(invalidSyntax.error.code).toBe("invalid_packet_syntax");
    expect(service.snapshot().pausedId).toBe(pausedId);

    const forwarded = service.forwardPacket(pausedId, '{"keepAliveId":"42"}');
    expect(forwarded.ok).toBe(true);
    const firstDecision = await first;
    expect(firstDecision.action).toBe("replace");
    if (firstDecision.action === "replace") {
      expect(firstDecision.data).toEqual({ keepAliveId: 42n });
      expect(
        serializePacket({
          version: "1.20.4",
          state: "play",
          direction: "incoming",
          name: "keep_alive",
          data: firstDecision.data as Record<string, unknown>,
        }),
      ).toEqual(firstDecision.raw);
    }
    // After forwarding, the second matching keep-alive became the paused head
    // while the non-matching third packet stays queued behind it.
    const next = service.snapshot();
    expect(next.queue.map((item) => [item.name, item.status])).toEqual([
      ["keep_alive", "paused"],
      ["set_time", "queued"],
    ]);
    expect(service.dropPacket(next.pausedId!).ok).toBe(true);
    await expect(second).resolves.toEqual({ action: "drop" });
    await expect(third).resolves.toEqual({ action: "allow" });
    await delay(0);
    expect(service.snapshot().queue).toEqual([]);
    expect(snapshots.length).toBeGreaterThan(0);
    service.dispose();
  });

  test("proxy integration: freezes traffic, applies JSON edits, and steps queue", async () => {
    const root = makeTempDir("intercept-live");
    cleanups.push(root);
    const { service } = makeService(join(root, "data"));
    try {
      expect(service.setRuleEnabled(service.snapshot().config.rules[0]!.id, false).ok).toBe(true);
      expect(
        service.saveRule({
          name: "Keep-alives",
          description: "",
          enabled: true,
          direction: "incoming",
          state: "play",
          patterns: ["keep_alive"],
        }).ok,
      ).toBe(true);
      expect(service.setEnabled(true).ok).toBe(true);

      const { backend, port: backendPort } = await startMockBackend("1.20.4", openBackends);
      const captures: CaptureRecordInput[] = [];
      const errors: AppError[] = [];
      const proxy = new ProxyServer({
        host: "127.0.0.1",
        port: 0,
        version: "1.20.4",
        targetHost: "127.0.0.1",
        targetPort: backendPort,
        identity: resolveOfflineIdentity("InterceptTester"),
        capture: (record) => captures.push(record),
        gatePacket: (input) => service.gate(input),
        onError: (error) => errors.push(error),
      });
      const bound = await proxy.start();
      const { client, serverClient } = await joinLoopbackClient(
        backend,
        "1.20.4",
        bound.port,
        "InterceptTester",
      );
      try {
        const received: string[] = [];
        client.on("keep_alive", (data: { keepAliveId: unknown }) => {
          received.push(`ka:${String(data.keepAliveId)}`);
        });
        client.on("update_time", (data: { time: unknown }) => {
          received.push(`time:${String(data.time)}`);
        });
        const remote = serverClient as unknown as { write(name: string, data: unknown): void };

        remote.write("keep_alive", { keepAliveId: 101n });
        await waitUntil(() => service.snapshot().pausedId !== null, 4_000, "first paused packet");
        const firstId = service.snapshot().pausedId!;

        remote.write("update_time", { age: 5n, time: 100n });
        remote.write("keep_alive", { keepAliveId: 102n });
        await waitUntil(
          () => service.snapshot().queue.length === 3,
          4_000,
          "queue filled behind paused packet",
        );
        await delay(80);
        expect(received).toEqual([]);

        const detail = service.getPausedPacket(firstId);
        expect(detail.ok).toBe(true);
        if (detail.ok) expect(detail.data.packet.json).toContain('"v": "101"');

        const forwarded = service.forwardPacket(firstId, '{"keepAliveId":"202"}');
        expect(forwarded.ok).toBe(true);
        await waitUntil(
          () => received.includes("ka:202") && received.includes("time:100"),
          4_000,
          "edited packet and queued non-matching packet",
        );
        await delay(60);
        expect(received).not.toContain("ka:101");
        expect(received).not.toContain("ka:102");

        await waitUntil(
          () => {
            const pausedId = service.snapshot().pausedId;
            return pausedId !== null && pausedId !== firstId;
          },
          4_000,
          "second matching packet paused",
        );
        const secondId = service.snapshot().pausedId!;
        const secondDetail = service.getPausedPacket(secondId);
        expect(secondDetail.ok).toBe(true);
        if (secondDetail.ok) expect(secondDetail.data.packet.json).toContain('"v": "102"');
        expect(service.snapshot().queue[1]).toBeUndefined();

        expect(service.forwardPacket(secondId, '{"keepAliveId":"103"}').ok).toBe(true);
        await waitUntil(() => received.includes("ka:103"), 4_000, "edited second keep-alive");
        await delay(60);
        expect(received).not.toContain("ka:102");
        expect(service.snapshot().queue).toEqual([]);

        const isRewrittenKeepAlive = (id: bigint) =>
          captures.some(
            (packet) =>
              packet.direction === "incoming" &&
              packet.name === "keep_alive" &&
              packet.provenance?.kind === "proxy_rewritten" &&
              packet.provenance.reason === "intercept_rewritten" &&
              (packet.data as { keepAliveId?: bigint }).keepAliveId === id,
          );
        expect(isRewrittenKeepAlive(202n)).toBe(true);
        expect(isRewrittenKeepAlive(103n)).toBe(true);
        expect(errors).toEqual([]);
      } finally {
        client.end();
        await proxy.stop();
      }
    } finally {
      service.dispose();
    }
  }, 30_000);

  test("persists rule edits and drops held packets when a session ends", async () => {
    const { service, dataDir } = makeService();
    service.saveRule({
      name: "All incoming",
      description: "",
      enabled: true,
      direction: "incoming",
      state: "any",
      patterns: ["*"],
    });
    service.setEnabled(true);
    const held = service.gate(keepAliveInput());
    service.sessionEnded();
    await expect(held).resolves.toEqual({ action: "drop" });
    expect(service.snapshot().queue).toEqual([]);

    const reloaded = makeService(dataDir);
    expect(reloaded.service.snapshot().config.rules.map((rule) => rule.name)).toEqual([
      "All packets",
      "All incoming",
    ]);
    reloaded.service.dispose();
    service.dispose();
  });
});
