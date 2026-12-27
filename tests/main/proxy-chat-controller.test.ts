import { describe, expect, test } from "bun:test";
import type { AppError, ProtocolState } from "@shared/contracts/models";
import type { ProtocolClient } from "@/main/protocol/catalog";
import type { ChatSigner } from "@/main/proxy/chat/chatSigning";
import {
  ProxyChatController,
  type ProxyChatHost,
} from "@/main/proxy/controllers/ProxyChatController";

function makeSigner(overrides: Partial<Record<string, unknown>> = {}): ChatSigner {
  return {
    createSessionUpdateParams: () => ({ sessionId: 1 }),
    handleLocalPacket: () => null,
    handleUpstreamPacket: () => null,
    setServerInfo: () => undefined,
    ...overrides,
  } as unknown as ChatSigner;
}

function setup(
  options: {
    signer?: ChatSigner;
    hasUpstream?: boolean;
    upstreamEncrypted?: boolean;
    localState?: ProtocolState;
    upstreamState?: ProtocolState;
    serializeOn?: ProxyChatHost["serializeOn"];
  } = {},
) {
  const events: string[] = [];
  const errors: AppError[] = [];
  const upstream = (options.hasUpstream ?? true) ? ({} as ProtocolClient) : undefined;
  const host: ProxyChatHost = {
    signer: options.signer ?? makeSigner(),
    upstream: () => upstream,
    upstreamEncrypted: () => options.upstreamEncrypted ?? true,
    localState: () => options.localState ?? "play",
    upstreamState: () => options.upstreamState ?? "play",
    writeUpstream: (raw) => events.push(`write:${raw.toString("hex")}`),
    serializeOn:
      options.serializeOn ??
      ((_client, name, params) => {
        events.push(`serialize:${name}:${String(params.message ?? "")}`);
        return Buffer.from(name);
      }),
    captureGenerated: (kind, name, raw, params) =>
      events.push(`capture:${kind}:${name}:${raw.toString("hex")}:${String(params.message ?? "")}`),
    reportError: (error) => errors.push(error),
  };
  return { controller: new ProxyChatController(host), events, errors };
}

describe("ProxyChatController", () => {
  test("passes the login UUID and encryption state to the signer", () => {
    const calls: unknown[] = [];
    const { controller } = setup({
      upstreamEncrypted: false,
      signer: makeSigner({
        setServerInfo: (info: unknown) => {
          calls.push(info);
        },
      }),
    });
    controller.setServerIdentity("fb9c70b4-3665-3cc1-8115-e9780d99e705");
    expect(calls).toEqual([
      { encrypted: false, serverUuid: "fb9c70b4-3665-3cc1-8115-e9780d99e705" },
    ]);
  });

  test("sends the chat session update once both sides are in play", () => {
    const { controller, events } = setup();
    controller.sendSessionUpdateIfNeeded();
    controller.sendSessionUpdateIfNeeded();
    expect(events).toEqual([
      "serialize:chat_session_update:",
      "write:636861745f73657373696f6e5f757064617465",
      "capture:chat_session:chat_session_update:636861745f73657373696f6e5f757064617465:",
    ]);
  });

  test("waits for play state or session params before sending the update", () => {
    const waiting = setup({ localState: "configuration" });
    waiting.controller.sendSessionUpdateIfNeeded();
    expect(waiting.events).toEqual([]);

    const noParams = setup({
      signer: makeSigner({ createSessionUpdateParams: () => null }),
    });
    noParams.controller.sendSessionUpdateIfNeeded();
    expect(noParams.events).toEqual([]);
  });

  test("reports session update serialization failures and retries later", () => {
    let attempts = 0;
    const { controller, events, errors } = setup({
      serializeOn: () => {
        attempts += 1;
        if (attempts === 1) throw new Error("encode failed");
        return Buffer.from([7]);
      },
    });
    controller.sendSessionUpdateIfNeeded();
    expect(errors.map((error) => error.code)).toEqual(["chat_signing_failed"]);
    expect(events).toEqual([]);
    controller.sendSessionUpdateIfNeeded();
    expect(events).toEqual(["write:07", "capture:chat_session:chat_session_update:07:"]);
  });

  test("forwards, drops, or rewrites outgoing local packets", () => {
    const forward = setup();
    expect(forward.controller.handleLocalPacket("chat_message", {})).toEqual({ kind: "forward" });

    const drop = setup({
      signer: makeSigner({ handleLocalPacket: () => ({ action: "drop" }) }),
    });
    expect(drop.controller.handleLocalPacket("message_acknowledgement", {})).toEqual({
      kind: "drop",
    });

    const replace = setup({
      signer: makeSigner({
        handleLocalPacket: () => ({
          action: "replace",
          name: "chat_message",
          params: { message: "hi" },
        }),
      }),
    });
    expect(replace.controller.handleLocalPacket("chat_message", {})).toEqual({
      kind: "replace",
      name: "chat_message",
      params: { message: "hi" },
      raw: Buffer.from("chat_message"),
    });
    expect(replace.events).toEqual(["serialize:chat_message:hi"]);
  });

  test("forwards when rewriting fails or the upstream is absent", () => {
    const signer = makeSigner({
      handleLocalPacket: () => ({
        action: "replace",
        name: "chat_message",
        params: { message: "hi" },
      }),
    });
    const missing = setup({ signer, hasUpstream: false });
    expect(missing.controller.handleLocalPacket("chat_message", {})).toEqual({ kind: "forward" });
    expect(missing.events).toEqual([]);

    const failing = setup({
      signer,
      serializeOn: () => {
        throw new Error("encode failed");
      },
    });
    expect(failing.controller.handleLocalPacket("chat_message", {})).toEqual({ kind: "forward" });
    expect(failing.errors.map((error) => error.code)).toEqual(["chat_signing_failed"]);
  });

  test("sends generated acknowledgements for incoming upstream packets", () => {
    const { controller, events } = setup({
      signer: makeSigner({
        handleUpstreamPacket: () => ({
          name: "message_acknowledgement",
          params: { message: "ack" },
        }),
      }),
    });
    controller.handleUpstreamPacket("chat_message", {});
    expect(events).toEqual([
      "serialize:message_acknowledgement:ack",
      "write:6d6573736167655f61636b6e6f776c656467656d656e74",
      "capture:chat_acknowledgement:message_acknowledgement:6d6573736167655f61636b6e6f776c656467656d656e74:ack",
    ]);
  });

  test("ignores upstream packets without a signer or reports handler errors", () => {
    let called = false;
    const noUpstream = setup({
      hasUpstream: false,
      signer: makeSigner({
        handleUpstreamPacket: () => {
          called = true;
          return null;
        },
      }),
    });
    noUpstream.controller.handleUpstreamPacket("chat_message", {});
    expect(called).toBe(false);

    const failing = setup({
      signer: makeSigner({
        handleUpstreamPacket: () => {
          throw new Error("bad packet");
        },
      }),
    });
    failing.controller.handleUpstreamPacket("chat_message", {});
    expect(failing.errors.map((error) => error.code)).toEqual(["chat_signing_failed"]);
  });
});
