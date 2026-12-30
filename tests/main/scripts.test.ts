import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProxyState } from "@shared/contracts/models";
import {
  emptyScriptsSnapshot,
  MAX_SCRIPT_LOGS,
  readScriptInput,
  readScriptRecord,
  SCRIPT_EXAMPLE,
  type ScriptHost,
  type ScriptLogEntry,
  type ScriptSendPacketRequest,
  type ScriptSessionSummary,
  type ScriptsSnapshot,
} from "@shared/scripts";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import { serializePacket } from "@/main/protocol/packetSerialize";
import { ScriptService } from "@/main/scripts/ScriptService";
import { makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupService(
  options: {
    dataDir?: string;
    now?: () => number;
    session?: () => ScriptSessionSummary | null;
    proxyState?: () => ProxyState;
    sendPacket?: (request: ScriptSendPacketRequest) => { ok: true } | { ok: false; reason: string };
    logFlushDelayMs?: number;
  } = {},
) {
  const root = options.dataDir ? null : makeTempDir("scripts");
  if (root) cleanups.push(root);
  const dataDir = options.dataDir ?? join(root!, "data");
  let clock = 1_700_000_000_000;
  const now = options.now ?? (() => (clock += 10));
  const sent: ScriptSendPacketRequest[] = [];
  const logs: ScriptLogEntry[] = [];
  const changes: ScriptsSnapshot[] = [];
  const currentSession = options.session ?? (() => null);
  const host: ScriptHost = {
    sendPacket: (request) => {
      sent.push(request);
      if (options.sendPacket) return options.sendPacket(request);
      return { ok: true };
    },
    getSession: () => currentSession(),
    getProxyState: () => options.proxyState?.() ?? { status: "stopped", sessionActive: false },
  };
  const service = new ScriptService({
    dataDir,
    host,
    now,
    onChanged: (snapshot) => changes.push(snapshot),
    onLogs: (entries) => logs.push(...entries),
    logFlushDelayMs: options.logFlushDelayMs ?? 5,
  });
  return { service, sent, logs, changes, dataDir, root };
}

function packetInput(
  overrides: Partial<{
    version: string;
    state: "login" | "configuration" | "play";
    direction: "incoming" | "outgoing";
    name: string;
    packetId: number;
    data: unknown;
    raw: Buffer;
    timestamp: number;
  }> = {},
) {
  return {
    version: "1.20.4",
    state: "play" as const,
    direction: "incoming" as const,
    name: "keep_alive",
    packetId: 0x26,
    data: { keepAliveId: 123n },
    raw: Buffer.from([0x26, 1, 2, 3]),
    timestamp: 1,
    ...overrides,
  };
}

describe("shared script validation", () => {
  test("normalizes valid inputs and rejects malformed ones", () => {
    const parsed = readScriptInput({
      name: "  Chat   logger ",
      description: "  logs chat ",
      source: "console.log('hi');",
      enabled: true,
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.script).toEqual({
        name: "Chat logger",
        description: "logs chat",
        source: "console.log('hi');",
        enabled: true,
      });
    }
    expect(readScriptInput(null).ok).toBe(false);
    expect(readScriptInput({ name: "", source: "x", enabled: true }).ok).toBe(false);
    expect(readScriptInput({ name: "x", source: "   ", enabled: true }).ok).toBe(false);
    expect(readScriptInput({ name: "x", source: "1", enabled: "yes" }).ok).toBe(false);
    expect(readScriptInput({ name: "x", source: "1\u0000", enabled: false }).ok).toBe(false);
    expect(
      readScriptRecord({
        id: "script-abc",
        name: "x",
        description: "",
        source: "1;",
        enabled: false,
        createdAt: 5,
        updatedAt: 6,
      }),
    ).toMatchObject({ id: "script-abc", name: "x", enabled: false, createdAt: 5, updatedAt: 6 });
    expect(readScriptRecord({ id: "bad id!", name: "x", source: "1", enabled: true })).toBeNull();
    expect(SCRIPT_EXAMPLE).toContain('cheese.on("packet.incoming"');
  });
});

describe("ScriptService CRUD and persistence", () => {
  test("creates, validates, updates, toggles, persists, and deletes scripts", () => {
    const { service, changes, dataDir } = setupService();

    const missingName = service.saveScript({
      name: "  ",
      description: "",
      source: "console.log(1);",
      enabled: false,
    });
    expect(missingName.ok).toBe(false);
    if (!missingName.ok) expect(missingName.error.code).toBe("invalid_script");

    const syntaxError = service.saveScript({
      name: "Broken",
      description: "",
      source: "cheese.on(",
      enabled: false,
    });
    expect(syntaxError.ok).toBe(false);
    if (!syntaxError.ok) expect(syntaxError.error.code).toBe("script_syntax_error");

    const created = service.saveScript({
      name: "Logger",
      description: "Logs events",
      source: SCRIPT_EXAMPLE,
      enabled: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.data.script.id;
    expect(id).toStartWith("script-");
    expect(created.data.snapshot.scripts).toHaveLength(1);
    expect(created.data.snapshot.statuses[id]?.state).toBe("disabled");
    expect(changes.length).toBeGreaterThan(0);

    const duplicate = service.saveScript({
      name: "logger",
      description: "",
      source: "1;",
      enabled: false,
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe("script_exists");

    const updated = service.saveScript(
      { name: "Logger 2", description: "Updated", source: "console.log('v2');", enabled: false },
      id,
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.data.script).toMatchObject({ id, name: "Logger 2", description: "Updated" });
    expect(updated.data.script.createdAt).toBe(created.data.script.createdAt);

    const enabled = service.setScriptEnabled(id, true);
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    expect(enabled.data.snapshot.statuses[id]?.state).toBe("ready");
    expect(enabled.data.snapshot.statuses[id]?.loadedAt).not.toBeNull();

    const wrongType = service.setScriptEnabled(id, "yes");
    expect(wrongType.ok).toBe(false);

    // A fresh service reads the persisted JSON store and auto-loads enabled scripts.
    const reloaded = setupService({ dataDir });
    const snapshot = reloaded.service.snapshot();
    expect(snapshot.scripts).toHaveLength(1);
    expect(snapshot.scripts[0]).toMatchObject({ id, name: "Logger 2", enabled: true });
    expect(snapshot.statuses[id]?.state).toBe("ready");

    const deleted = service.deleteScript(id);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.data.snapshot.scripts).toHaveLength(0);
    expect(service.deleteScript(id).ok).toBe(false);
    service.dispose();
    reloaded.service.dispose();
  });
});

describe("ScriptEngine event dispatch", () => {
  test("runs session and packet handlers, rewrites data, drops packets, and sends packets", async () => {
    const { service, sent, logs, changes } = setupService({
      session: () => ({
        version: "1.20.4",
        targetHost: "mc.example",
        targetPort: 25565,
        startedAt: 1,
      }),
      proxyState: () => ({ status: "listening", sessionActive: true, version: "1.20.4" }),
    });
    const created = service.saveScript({
      name: "Worker",
      description: "",
      source: `
        cheese.on("session.start", (event) => console.log("start", event.version, event.targetPort));
        cheese.on("session.end", (event) => console.log("end", event.durationMs));
        cheese.on("packet", (event) => console.log("raw", event.rawHex.length > 0));
        cheese.on("packet.incoming", (event) => {
          if (event.name === "keep_alive") {
            console.log("ka", event.data.keepAliveId);
            cheese.sendToServer("note", {
              id: event.data.keepAliveId,
              bytes: new Uint8Array([1, 2, 3]),
            });
            console.log("session", cheese.session().version, cheese.proxyState().status);
            event.data.keepAliveId = event.data.keepAliveId + 1n;
            event.modify();
          }
        });
        cheese.on("packet.outgoing", (event) => {
          if (event.name === "drop_me") return false;
          if (event.name === "chat_command") event.setData({});
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.data.script.id;

    service.sessionStarted({
      version: "1.20.4",
      targetHost: "mc.example",
      targetPort: 25565,
      timestamp: Date.now(),
    });

    const replace = service.interceptPacket(packetInput());
    expect(replace.action).toBe("replace");
    if (replace.action === "replace") {
      expect(replace.data).toEqual({ keepAliveId: 124n });
      expect(replace.raw).toEqual(
        serializePacket({
          version: "1.20.4",
          state: "play",
          direction: "incoming",
          name: "keep_alive",
          data: { keepAliveId: 124n },
        }),
      );
    }

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      direction: "outgoing",
      name: "note",
      data: { id: 123n, bytes: Buffer.from([1, 2, 3]) },
      state: null,
      unsafe: false,
    });

    const dropped = service.interceptPacket(
      packetInput({ direction: "outgoing", name: "drop_me", data: {}, raw: Buffer.from([1]) }),
    );
    expect(dropped.action).toBe("drop");

    const invalidReplacement = service.interceptPacket(
      packetInput({
        direction: "outgoing",
        name: "chat_command",
        data: {
          command: "hi",
          timestamp: 0n,
          salt: 0n,
          argumentSignatures: [],
          messageCount: 0,
          acknowledged: Buffer.alloc(0),
        },
        raw: Buffer.from([2]),
      }),
    );
    // Emptying chat_command drops required fields, so validation rejects the edit and the packet is allowed.
    expect(invalidReplacement.action).toBe("allow");

    service.sessionEnded();

    await waitUntil(() => logs.some((entry) => entry.message.startsWith("end ")), 1000, "logs");
    const messages = logs.map((entry) => entry.message);
    expect(messages.some((message) => message.startsWith("start 1.20.4 25565"))).toBe(true);
    expect(messages.some((message) => message.startsWith("raw true"))).toBe(true);
    expect(messages).toContain("ka 123n");
    expect(messages).toContain("session 1.20.4 listening");
    expect(messages.some((message) => message.startsWith("end "))).toBe(true);
    expect(
      messages.some(
        (message) =>
          message.includes("Modified chat_command failed packet syntax validation") &&
          message.includes("acknowledged"),
      ),
    ).toBe(true);

    const status = service.snapshot().statuses[id];
    expect(status?.eventsHandled).toBeGreaterThan(0);
    expect(status?.actionsTaken).toBeGreaterThanOrEqual(3);
    expect(changes.some((snapshot) => snapshot.statuses[id]?.state === "error")).toBe(true);
    service.dispose();
  });

  test("reports handler errors and timeouts without dropping packets, and reload clears status", async () => {
    const { service, logs } = setupService();
    const created = service.saveScript({
      name: "Thrower",
      description: "",
      source: `
        cheese.on("packet.incoming", (event) => {
          if (event.name === "boom") throw new Error("kaboom");
          if (event.name === "loop") while (true) {}
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.data.script.id;

    const allowed = service.interceptPacket(
      packetInput({ name: "boom", data: { x: 1 }, raw: Buffer.from([1]) }),
    );
    expect(allowed.action).toBe("allow");
    await waitUntil(
      () => logs.some((entry) => entry.level === "error" && entry.message.includes("kaboom")),
      1000,
      "runtime error log",
    );
    expect(service.snapshot().statuses[id]).toMatchObject({
      state: "error",
      lastError: "Error: kaboom",
    });

    const started = Date.now();
    const timedOut = service.interceptPacket(
      packetInput({ name: "loop", data: {}, raw: Buffer.from([1]) }),
    );
    const elapsed = Date.now() - started;
    expect(timedOut.action).toBe("allow");
    expect(elapsed).toBeGreaterThanOrEqual(30);
    expect(elapsed).toBeLessThan(1500);
    expect(service.snapshot().statuses[id]?.lastError).toContain("timed out after 50 ms");

    const reloaded = service.saveScript(
      {
        name: "Thrower",
        description: "",
        source: "cheese.on('packet.incoming', () => console.log('calm'));",
        enabled: true,
      },
      id,
    );
    expect(reloaded.ok).toBe(true);
    expect(service.snapshot().statuses[id]).toMatchObject({ state: "ready", lastError: null });
    service.dispose();
  });

  test("isolates scripts, enforces log and send limits, and clears timers on disable", async () => {
    const { service, sent, logs } = setupService();
    const limited = service.saveScript({
      name: "Limits",
      description: "",
      source: `
        console.log("node", typeof process, typeof require, typeof Buffer, typeof globalThis.__cheeseHostBridge);
        cheese.on("packet.incoming", (event) => {
          for (let index = 0; index < 30; index += 1) console.log("line", index);
          for (let index = 0; index < 20; index += 1) cheese.sendToServer("keep_alive", { keepAliveId: BigInt(index) });
        });
      `,
      enabled: true,
    });
    expect(limited.ok).toBe(true);
    if (!limited.ok) return;
    const limitedId = limited.data.script.id;
    await waitUntil(
      () => logs.some((entry) => entry.message.startsWith("node ")),
      1000,
      "top-level log",
    );
    const topLevel = logs.find((entry) => entry.message.startsWith("node "));
    expect(topLevel?.message).toBe("node object function function undefined");

    service.interceptPacket(packetInput());
    // 16 sends succeed, then the bridge throws inside the handler loop and logs a runtime error.
    expect(sent).toHaveLength(16);
    expect(service.snapshot().statuses[limitedId]?.state).toBe("error");
    await waitUntil(
      () => logs.filter((entry) => entry.message.startsWith("line ")).length === 20,
      1000,
      "capped handler logs",
    );
    expect(logs.filter((entry) => entry.message.startsWith("line ")).length).toBe(20);

    // Timers are cleared when a script is disabled, and the log ring is capped.
    const timed = service.saveScript({
      name: "Timer",
      description: "",
      source: `setTimeout(() => console.log("late"), 40); setInterval(() => console.log("tick"), 15);`,
      enabled: true,
    });
    expect(timed.ok).toBe(true);
    if (!timed.ok) return;
    const disabled = service.setScriptEnabled(timed.data.script.id, false);
    expect(disabled.ok).toBe(true);
    const countBefore = logs.length;
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(logs.slice(countBefore).some((entry) => entry.message === "late")).toBe(false);

    // The engine keeps only the newest MAX_SCRIPT_LOGS entries in its snapshot ring.
    const chatty = service.saveScript({
      name: "Chatty",
      description: "",
      source: `cheese.on("packet.incoming", () => { for (let i = 0; i < 20; i += 1) console.log("ring", i); });`,
      enabled: true,
    });
    expect(chatty.ok).toBe(true);
    for (let index = 0; index < 14; index += 1) service.interceptPacket(packetInput());
    const snapshotLogs = service.snapshot().logs;
    expect(snapshotLogs.length).toBe(MAX_SCRIPT_LOGS);
    expect(snapshotLogs[snapshotLogs.length - 1]?.message).toBe("ring 19");
    service.dispose();
  });

  test("supports Node.js APIs, helper requires, file access, and async handlers", async () => {
    const { service, logs, dataDir } = setupService();
    const scriptsDir = join(dataDir, "scripts");
    writeFileSync(
      join(scriptsDir, "helper.cjs"),
      'module.exports = { greeting: "hello from helper" };\n',
    );

    const created = service.saveScript({
      name: "Node APIs",
      description: "",
      source: `
        const path = require("node:path");
        const fs = require("node:fs");
        const helper = require("./helper.cjs");
        console.log("node", typeof process.version, Buffer.from("hi").toString("hex"));
        console.log("dir", path.basename(__dirname), path.basename(__filename), helper.greeting);
        fs.writeFileSync(path.join(__dirname, "out.txt"), "written by script");
        cheese.on("packet.incoming", async (event) => {
          await new Promise((resolve) => setTimeout(resolve, 15));
          console.log("async done", event.name);
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.data.script.id;

    await waitUntil(
      () => logs.some((entry) => entry.message.startsWith("node ")),
      1000,
      "Node.js top-level log",
    );
    expect(logs.some((entry) => entry.message === "node string 6869")).toBe(true);
    expect(logs.some((entry) => entry.message === `dir scripts ${id}.js hello from helper`)).toBe(
      true,
    );
    expect(readFileSync(join(scriptsDir, "out.txt"), "utf8")).toBe("written by script");
    expect(service.snapshot().statuses[id]?.state).toBe("ready");

    expect(service.interceptPacket(packetInput()).action).toBe("allow");
    await waitUntil(
      () => logs.some((entry) => entry.message === "async done keep_alive"),
      1000,
      "async handler log",
    );
    expect(service.snapshot().statuses[id]?.state).toBe("ready");

    const rejecting = service.saveScript({
      name: "Async throw",
      description: "",
      source: `cheese.on("packet.incoming", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error("async boom");
      });`,
      enabled: true,
    });
    expect(rejecting.ok).toBe(true);
    if (!rejecting.ok) return;
    service.interceptPacket(packetInput());
    await waitUntil(
      () => logs.some((entry) => entry.message.includes("async boom")),
      1000,
      "async rejection log",
    );
    expect(service.snapshot().statuses[rejecting.data.script.id]).toMatchObject({
      state: "error",
    });
    service.dispose();
  });

  test("runs scripts in order, passes rewritten data between them, and marks top-level load errors", () => {
    const { service, logs } = setupService();
    const first = service.saveScript({
      name: "First",
      description: "",
      source: `cheese.on("packet.incoming", (event) => {
        if (event.name !== "keep_alive") return;
        event.data.keepAliveId = 900n;
        event.modify();
      });`,
      enabled: true,
    });
    const second = service.saveScript({
      name: "Second",
      description: "",
      source: `cheese.on("packet.incoming", (event) => {
        if (event.name !== "keep_alive") return;
        console.log("seen", event.data.keepAliveId);
        if (event.data.keepAliveId === 900n) return false;
      });`,
      enabled: true,
    });
    expect(first.ok && second.ok).toBe(true);

    // Second sees First's rewritten data and drops the packet, so it is never captured.
    expect(service.interceptPacket(packetInput()).action).toBe("drop");

    const broken = service.saveScript({
      name: "Broken",
      description: "",
      source: `throw new Error("top-level boom");`,
      enabled: true,
    });
    expect(broken.ok).toBe(true);
    if (!broken.ok) return;
    const brokenId = broken.data.script.id;
    expect(broken.data.snapshot.statuses[brokenId]).toMatchObject({
      state: "error",
      loadedAt: null,
    });
    expect(broken.data.snapshot.statuses[brokenId]?.lastError).toContain("top-level boom");
    expect(
      logs.some(
        (entry) =>
          entry.scriptId === brokenId &&
          entry.level === "error" &&
          entry.message.includes("top-level boom"),
      ) ||
        broken.data.snapshot.logs.some(
          (entry) =>
            entry.scriptId === brokenId &&
            entry.level === "error" &&
            entry.message.includes("top-level boom"),
        ),
    ).toBe(true);

    // A failed load is isolated: the earlier scripts still intercept packets.
    expect(service.interceptPacket(packetInput()).action).toBe("drop");
    service.dispose();
  });

  test("supports interval callbacks and clears logs", async () => {
    const { service, logs, sent } = setupService();
    const created = service.saveScript({
      name: "Ticker",
      description: "",
      source: `
        let count = 0;
        cheese.on("packet.outgoing", () => {
          const timer = setInterval(() => {
            count += 1;
            console.log("tick", count);
            cheese.sendToServer("tick_packet", { count });
            if (count >= 2) clearInterval(timer);
          }, 10);
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    service.interceptPacket(
      packetInput({
        direction: "outgoing",
        name: "chat",
        data: {},
        raw: Buffer.from([1]),
      }),
    );
    await waitUntil(() => logs.some((entry) => entry.message === "tick 2"), 1000, "timer ticks");
    expect(sent.some((request) => request.name === "tick_packet")).toBe(true);
    expect(sent.some((request) => request.data.count === 2)).toBe(true);

    const cleared = service.clearLogs();
    expect(cleared.ok).toBe(true);
    if (cleared.ok) expect(cleared.data.snapshot.logs).toHaveLength(0);
    service.dispose();
  });

  test("validates script-rewritten packets unless the handler uses modifyUnsafe", async () => {
    const { service, logs } = setupService();
    const created = service.saveScript({
      name: "Rewriter",
      description: "",
      source: `
        cheese.on("packet.outgoing", (event) => {
          if (event.name !== "client_command") return;
          if (event.data.actionId === "request_stats") {
            event.data.actionId = "not_an_action";
            event.modify();
          }
          if (event.data.actionId === "perform_respawn") {
            event.setDataUnsafe({ actionId: "not_an_action" });
          }
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const rejected = service.interceptPacket(
      packetInput({
        direction: "outgoing",
        name: "client_command",
        data: { actionId: "request_stats" },
        raw: Buffer.from([8, 1]),
      }),
    );
    expect(rejected.action).toBe("allow");
    await waitUntil(
      () =>
        logs.some((entry) =>
          entry.message.includes("Modified client_command failed packet syntax validation"),
        ),
      1000,
      "validation error log",
    );

    const unsafe = service.interceptPacket(
      packetInput({
        direction: "outgoing",
        name: "client_command",
        data: { actionId: "perform_respawn" },
        raw: Buffer.from([8, 0]),
      }),
    );
    expect(unsafe.action).toBe("replace");
    if (unsafe.action === "replace") {
      expect(unsafe.data).toEqual({ actionId: "not_an_action" });
      expect(unsafe.raw).toEqual(
        serializePacket({
          version: "1.20.4",
          state: "play",
          direction: "outgoing",
          name: "client_command",
          data: { actionId: "not_an_action" },
        }),
      );
    }
    service.dispose();
  });

  test("passes unsafe send requests through the host bridge", async () => {
    const { service, sent } = setupService();
    const created = service.saveScript({
      name: "Unsafe sender",
      description: "",
      source: `
        cheese.on("packet.incoming", () => {
          cheese.sendToServerUnsafe("client_command", { actionId: "not_an_action" });
        });
      `,
      enabled: true,
    });
    expect(created.ok).toBe(true);
    const result = service.interceptPacket(packetInput());
    expect(result.action).toBe("allow");
    expect(sent).toEqual([
      {
        direction: "outgoing",
        name: "client_command",
        data: { actionId: "not_an_action" },
        state: null,
        unsafe: true,
      },
    ]);
    service.dispose();
  });
});

describe("scripting proxy integration", () => {
  test("drops, rewrites, and injects packets in a live session and exposes scripts through AppService", async () => {
    const root = makeTempDir("scripts-live");
    cleanups.push(root);
    const dataDir = join(root, "data");
    const downloadsDir = join(root, "downloads");
    const outbound: OutboundMessage[] = [];
    const service = new AppService({
      dataDir,
      downloadsDir,
      emit: (message) => outbound.push(message),
      configWatchIntervalMs: 0,
      joinServerFactory: () => ({
        join(_token, _profile, _serverId, _secret, _publicKey, callback) {
          callback(null);
        },
      }),
    });
    try {
      expect(service.getScriptsSnapshot()).toEqual(emptyScriptsSnapshot());
      expect(service.addOfflineAccount("ScriptTester").ok).toBe(true);
      const saved = service.saveScript({
        name: "Traffic rules",
        description: "Live integration script",
        source: `
          cheese.on("session.start", (event) => console.log("started", event.version, event.targetHost));
          cheese.on("packet.incoming", (event) => {
            if (event.name !== "keep_alive") return;
            console.log("ka", event.data.keepAliveId);
            if (event.data.keepAliveId === 111n) return false;
            if (event.data.keepAliveId === 222n) {
              event.data.keepAliveId = 333n;
              event.modify();
              cheese.sendToClient("keep_alive", { keepAliveId: 555n });
              cheese.sendToServer("keep_alive", { keepAliveId: 444n });
              try {
                cheese.sendToServer("keep_alive", {});
              } catch (error) {
                console.log("send rejected", error.message);
              }
              cheese.sendToServerUnsafe("client_command", { actionId: "not_an_action" });
            }
          });
          cheese.on("session.end", (event) => console.log("ended", event.durationMs));
        `,
        enabled: true,
      });
      expect(saved.ok).toBe(true);

      const { client, serverClient } = await startBackendProxy({
        service,
        openBackends,
        version: "1.20.4",
      });
      const receivedByClient: string[] = [];
      const receivedByServer: string[] = [];
      client.on("keep_alive", (data: { keepAliveId: unknown }) => {
        receivedByClient.push(String(data.keepAliveId));
      });
      (
        serverClient as {
          on: (event: string, handler: (data: { keepAliveId: unknown }) => void) => void;
        }
      ).on("keep_alive", (data) => {
        receivedByServer.push(String(data.keepAliveId));
      });
      const remote = serverClient as unknown as { write(name: string, data: unknown): void };

      await waitUntil(
        () => {
          const logs = service.getScriptsSnapshot().logs;
          return logs.some((entry) => entry.message.startsWith("started "));
        },
        4000,
        "session start log",
      );

      remote.write("keep_alive", { keepAliveId: 111n });
      await waitUntil(
        () => service.getScriptsSnapshot().logs.some((entry) => entry.message === "ka 111n"),
        4000,
        "dropped keep-alive log",
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(receivedByClient).not.toContain("111");

      remote.write("keep_alive", { keepAliveId: 222n });
      await waitUntil(() => receivedByClient.includes("333"), 4000, "rewritten keep-alive");
      await waitUntil(() => receivedByClient.includes("555"), 4000, "client injection");
      await waitUntil(() => receivedByServer.includes("444"), 4000, "server injection");
      await waitUntil(
        () =>
          service
            .getScriptsSnapshot()
            .logs.some(
              (entry) =>
                entry.message.startsWith("send rejected") && entry.message.includes("keepAliveId"),
            ),
        4000,
        "invalid script send rejected",
      );

      const stored = service.getAllStoredPackets();
      expect(
        stored.some(
          (packet) =>
            packet.direction === "incoming" &&
            packet.name === "keep_alive" &&
            packet.provenance.kind === "proxy_rewritten" &&
            packet.provenance.reason === "script_rewritten" &&
            (packet.data as { keepAliveId?: bigint }).keepAliveId === 333n,
        ),
      ).toBe(true);
      expect(
        stored.some(
          (packet) =>
            packet.direction === "incoming" &&
            packet.name === "keep_alive" &&
            packet.provenance.kind === "proxy_generated" &&
            packet.provenance.reason === "script_sent" &&
            (packet.data as { keepAliveId?: bigint }).keepAliveId === 555n,
        ),
      ).toBe(true);
      expect(
        stored.some(
          (packet) =>
            packet.direction === "outgoing" &&
            packet.name === "keep_alive" &&
            packet.provenance.kind === "proxy_generated" &&
            packet.provenance.reason === "script_sent" &&
            (packet.data as { keepAliveId?: bigint }).keepAliveId === 444n,
        ),
      ).toBe(true);
      expect(
        stored.some(
          (packet) =>
            packet.direction === "outgoing" &&
            packet.name === "client_command" &&
            packet.provenance.kind === "proxy_generated" &&
            packet.provenance.reason === "script_sent" &&
            (packet.data as { actionId?: string }).actionId === "not_an_action",
        ),
      ).toBe(true);
      expect(
        stored.some(
          (packet) =>
            packet.direction === "outgoing" &&
            packet.name === "keep_alive" &&
            (packet.data as { keepAliveId?: bigint }).keepAliveId === undefined,
        ),
      ).toBe(false);
      expect(stored.some((packet) => packet.raw.length > 0 && packet.name === "keep_alive")).toBe(
        true,
      );

      client.end();
      await waitUntil(
        () => service.getScriptsSnapshot().logs.some((entry) => entry.message.startsWith("ended ")),
        4000,
        "session end log",
      );
      await service.stopListening();
      await new Promise((resolve) => setTimeout(resolve, 80));

      expect(outbound.some((message) => message.type === "scriptsChanged")).toBe(true);
      expect(
        outbound.some(
          (message) =>
            message.type === "scriptLogs" &&
            message.payload.entries.some((entry) => entry.message === "ka 222n"),
        ),
      ).toBe(true);
      expect(service.getBootstrap().scripts.scripts).toHaveLength(1);
    } finally {
      await service.dispose();
    }
  }, 30_000);
});
