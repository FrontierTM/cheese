import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { buildChatSignableForTests, ChatSigner } from "@/main/proxy/chat/chatSigning";
import type { ProfileKeys } from "@/main/proxy/upstreamEncryption";

const SENDER_UUID = "11111111-2222-4333-8444-555555555555";
const OTHER_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OFFLINE_UUID = "fb9c70b4-3665-3cc1-8115-e9780d99e705";
const TIMESTAMP = 1_700_000_000_000n;
const ONLINE_SERVER = { encrypted: true, serverUuid: SENDER_UUID };

function makeKeys(): ProfileKeys {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    public: publicKey,
    private: privateKey,
    publicDER: publicKey.export({ type: "spki", format: "der" }) as Buffer,
    privateDER: privateKey.export({ type: "pkcs8", format: "der" }) as Buffer,
    signature: Buffer.alloc(256, 1),
    signatureV2: Buffer.alloc(256, 2),
    expiresOn: new Date(1_800_000_000_000),
  };
}

function commandTree(): Record<string, unknown> {
  return {
    rootIndex: 0,
    nodes: [
      { children: [1] },
      { children: [2], extraNodeData: { name: "say", parser: "brigadier:literal" } },
      { children: [], extraNodeData: { name: "message", parser: "minecraft:message" } },
    ],
  };
}

describe("secure chat signing", () => {
  test("1.19.3+ sends a chat session update and signs chat messages with acknowledgements", () => {
    const keys = makeKeys();
    const signer = new ChatSigner({
      version: "1.19.3",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
      server: ONLINE_SERVER,
    });
    const session = signer.createSessionUpdateParams();
    expect(session).not.toBeNull();
    expect(session?.sessionUUID).toMatch(/^[0-9a-f-]{36}$/);
    expect(session?.expireTime).toBe(BigInt(keys.expiresOn!.getTime()));
    expect(session?.publicKey).toEqual(keys.publicDER);
    expect(session?.signature).toEqual(keys.signatureV2);

    const first = signer.handleLocalPacket("chat_message", {
      message: "hello",
      timestamp: TIMESTAMP,
      salt: 42n,
      signature: Buffer.alloc(256, 9),
      offset: 5,
      acknowledged: Buffer.alloc(3, 1),
    });
    expect(first?.action).toBe("replace");
    if (first?.action !== "replace") return;
    expect(first.name).toBe("chat_message");
    expect(first.params.offset).toBe(0);
    expect(first.params.acknowledged).toEqual(Buffer.alloc(3));
    expect(first.params.checksum).toBeUndefined();
    const firstSignature = first.params.signature as Buffer;
    expect(Buffer.isBuffer(firstSignature)).toBe(true);
    const firstSignable = buildChatSignableForTests("sessions", {
      senderUuid: SENDER_UUID,
      sessionUUID: session?.sessionUUID as string,
      index: 0,
      message: "hello",
      timestamp: TIMESTAMP,
      salt: 42n,
    });
    expect(ChatSigner.verifySignature(firstSignable, firstSignature, keys.public)).toBe(true);

    const seenSignature = Buffer.alloc(256, 7);
    expect(signer.handleUpstreamPacket("player_chat", { signature: seenSignature })).toBeNull();
    const second = signer.handleLocalPacket("chat_message", {
      message: "again",
      timestamp: TIMESTAMP + 1000n,
      salt: 43n,
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(second?.action).toBe("replace");
    if (second?.action !== "replace") return;
    expect(second.params.offset).toBe(1);
    expect(second.params.acknowledged).toEqual(Buffer.from([0, 0, 8]));
    const secondSignable = buildChatSignableForTests("sessions", {
      senderUuid: SENDER_UUID,
      sessionUUID: session?.sessionUUID as string,
      index: 1,
      message: "again",
      timestamp: TIMESTAMP + 1000n,
      salt: 43n,
      acknowledgements: [seenSignature],
    });
    expect(
      ChatSigner.verifySignature(secondSignable, second.params.signature as Buffer, keys.public),
    ).toBe(true);
  });

  test("1.19.3+ emits message acknowledgements after 64 pending signed messages and clears hidden signatures", () => {
    const signer = new ChatSigner({
      version: "1.20.5",
      senderUuid: SENDER_UUID,
      profileKeys: makeKeys(),
      server: ONLINE_SERVER,
    });
    for (let index = 0; index < 64; index += 1) {
      const signature = Buffer.alloc(256, index);
      expect(signer.handleUpstreamPacket("player_chat", { signature })).toBeNull();
    }
    const ack = signer.handleUpstreamPacket("player_chat", {
      signature: Buffer.alloc(256, 64),
    });
    expect(ack).toEqual({ name: "message_acknowledgement", params: { count: 65 } });

    const hiddenSigner = new ChatSigner({
      version: "1.20.5",
      senderUuid: SENDER_UUID,
      profileKeys: makeKeys(),
      server: ONLINE_SERVER,
    });
    const hidden = Buffer.alloc(256, 3);
    hiddenSigner.handleUpstreamPacket("player_chat", { signature: hidden });
    hiddenSigner.handleUpstreamPacket("hide_message", { id: 0, signature: hidden });
    const message = hiddenSigner.handleLocalPacket("chat_message", {
      message: "visible only",
      timestamp: TIMESTAMP,
      salt: 1n,
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(message?.action).toBe("replace");
    if (message?.action !== "replace") return;
    expect(message.params.acknowledged).toEqual(Buffer.alloc(3));
  });

  test("1.20.5+ converts unsigned chat commands to signed commands using the command tree", () => {
    const keys = makeKeys();
    const signer = new ChatSigner({
      version: "1.20.5",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
      server: ONLINE_SERVER,
    });
    signer.handleUpstreamPacket("declare_commands", commandTree());
    const result = signer.handleLocalPacket("chat_command", { command: "say hello world" });
    expect(result?.action).toBe("replace");
    if (result?.action !== "replace") return;
    expect(result.name).toBe("chat_command_signed");
    expect(result.params.command).toBe("say hello world");
    expect(result.params.messageCount).toBe(0);
    expect(result.params.acknowledged).toEqual(Buffer.alloc(3));
    const signatures = result.params.argumentSignatures as Array<{
      argumentName: string;
      signature: Buffer;
    }>;
    expect(signatures).toHaveLength(1);
    expect(signatures[0]?.argumentName).toBe("message");
    const session = signer.createSessionUpdateParams();
    const signable = buildChatSignableForTests("sessions", {
      senderUuid: SENDER_UUID,
      sessionUUID: session?.sessionUUID as string,
      index: 0,
      message: "hello world",
      timestamp: result.params.timestamp as bigint,
      salt: result.params.salt as bigint,
    });
    expect(ChatSigner.verifySignature(signable, signatures[0]!.signature, keys.public)).toBe(true);

    const signed = signer.handleLocalPacket("chat_command_signed", {
      command: "say second",
      timestamp: TIMESTAMP,
      salt: 9n,
      argumentSignatures: [],
      messageCount: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(signed?.action).toBe("replace");
    if (signed?.action !== "replace") return;
    expect(signed.name).toBe("chat_command_signed");
    expect(signed.params.timestamp).toBe(TIMESTAMP);
    expect(signed.params.salt).toBe(9n);

    const withoutKeys = new ChatSigner({ version: "1.20.5", senderUuid: SENDER_UUID });
    withoutKeys.handleUpstreamPacket("declare_commands", commandTree());
    expect(withoutKeys.handleLocalPacket("chat_command", { command: "say hi" })).toBeNull();
    expect(
      withoutKeys.handleLocalPacket("chat_command_signed", {
        command: "say hi",
        timestamp: TIMESTAMP,
        salt: 1n,
        argumentSignatures: [],
        messageCount: 0,
        acknowledged: Buffer.alloc(3),
      }),
    ).toEqual({ action: "replace", name: "chat_command", params: { command: "say hi" } });
  });

  test("1.21.5+ includes the chat checksum and 1.19.3-1.20.4 command packets keep messageCount", () => {
    const keys = makeKeys();
    const checksumSigner = new ChatSigner({
      version: "26.1",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
      server: ONLINE_SERVER,
    });
    const message = checksumSigner.handleLocalPacket("chat_message", {
      message: "checksum",
      timestamp: TIMESTAMP,
      salt: 4n,
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(message?.action).toBe("replace");
    if (message?.action === "replace") {
      expect(message.params.checksum).toBe(1);
    }

    const legacyCommandSigner = new ChatSigner({
      version: "1.20.4",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
      server: ONLINE_SERVER,
    });
    legacyCommandSigner.handleUpstreamPacket("declare_commands", commandTree());
    const command = legacyCommandSigner.handleLocalPacket("chat_command", {
      command: "say old",
      timestamp: TIMESTAMP,
      salt: 5n,
      argumentSignatures: [],
      messageCount: 2,
      acknowledged: Buffer.alloc(3),
    });
    expect(command?.action).toBe("replace");
    if (command?.action !== "replace") return;
    expect(command.name).toBe("chat_command");
    expect(command.params.messageCount).toBe(0);
    expect(command.params.checksum).toBeUndefined();
    expect((command.params.argumentSignatures as unknown[]).length).toBe(1);
  });

  test("1.19.2 chains signatures through previous own and seen messages", () => {
    const keys = makeKeys();
    const signer = new ChatSigner({
      version: "1.19.2",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
    });
    const first = signer.handleLocalPacket("chat_message", {
      message: "first",
      timestamp: TIMESTAMP,
      salt: 11n,
      signedPreview: false,
      previousMessages: [],
      lastRejectedMessage: null,
    });
    expect(first?.action).toBe("replace");
    if (first?.action !== "replace") return;
    const firstSignature = first.params.signature as Buffer;
    const firstSignable = buildChatSignableForTests("chained-hash", {
      senderUuid: SENDER_UUID,
      message: "first",
      timestamp: TIMESTAMP,
      salt: 11n,
    });
    expect(ChatSigner.verifySignature(firstSignable, firstSignature, keys.public)).toBe(true);

    const otherSignature = Buffer.alloc(256, 5);
    signer.handleUpstreamPacket("player_chat", {
      senderUuid: OTHER_UUID,
      signature: otherSignature,
    });
    signer.handleUpstreamPacket("chat_preview", { message: "Preview: second" });
    const second = signer.handleLocalPacket("chat_message", {
      message: "second",
      timestamp: TIMESTAMP + 1000n,
      salt: 12n,
      signedPreview: true,
      previousMessages: [],
      lastRejectedMessage: null,
    });
    expect(second?.action).toBe("replace");
    if (second?.action !== "replace") return;
    expect(second.params.previousMessages).toEqual([
      { messageSender: OTHER_UUID, messageSignature: otherSignature },
    ]);
    const secondSignable = buildChatSignableForTests("chained-hash", {
      senderUuid: SENDER_UUID,
      message: "second",
      timestamp: TIMESTAMP + 1000n,
      salt: 12n,
      preview: "Preview: second",
      previousOwnSignature: firstSignature,
      previousSeen: [{ sender: OTHER_UUID, signature: otherSignature }],
    });
    expect(
      ChatSigner.verifySignature(secondSignable, second.params.signature as Buffer, keys.public),
    ).toBe(true);

    for (let index = 0; index < 64; index += 1) {
      expect(
        signer.handleUpstreamPacket("player_chat", {
          senderUuid: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          signature: Buffer.alloc(256, index),
        }),
      ).toBeNull();
    }
    const ack = signer.handleUpstreamPacket("player_chat", {
      senderUuid: "00000000-0000-4000-8000-000000000064",
      signature: Buffer.alloc(256, 64),
    });
    expect(ack?.name).toBe("message_acknowledgement");
  });

  test("1.19 signs messages and command arguments with the legacy payload", () => {
    const keys = makeKeys();
    const signer = new ChatSigner({
      version: "1.19",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
    });
    signer.handleUpstreamPacket("declare_commands", commandTree());
    const chat = signer.handleLocalPacket("chat_message", {
      message: "legacy",
      timestamp: TIMESTAMP,
      salt: 21n,
      signature: Buffer.alloc(256, 1),
      signedPreview: false,
    });
    expect(chat?.action).toBe("replace");
    if (chat?.action !== "replace") return;
    const signable = buildChatSignableForTests("legacy", {
      senderUuid: SENDER_UUID,
      message: "legacy",
      timestamp: TIMESTAMP,
      salt: 21n,
    });
    expect(ChatSigner.verifySignature(signable, chat.params.signature as Buffer, keys.public)).toBe(
      true,
    );

    const command = signer.handleLocalPacket("chat_command", {
      command: "say hey",
      timestamp: TIMESTAMP,
      salt: 22n,
      argumentSignatures: [],
      signedPreview: false,
    });
    expect(command?.action).toBe("replace");
    if (command?.action !== "replace") return;
    const argumentSignatures = command.params.argumentSignatures as Array<{
      argumentName: string;
      signature: Buffer;
    }>;
    expect(argumentSignatures).toHaveLength(1);
    const commandSignable = buildChatSignableForTests("legacy", {
      senderUuid: SENDER_UUID,
      message: "hey",
      timestamp: TIMESTAMP,
      salt: 22n,
    });
    expect(
      ChatSigner.verifySignature(commandSignable, argumentSignatures[0]!.signature, keys.public),
    ).toBe(true);
  });

  test("without profile keys messages are emitted unsigned and session updates are skipped", () => {
    const signer = new ChatSigner({ version: "1.20.5", senderUuid: SENDER_UUID });
    expect(signer.createSessionUpdateParams()).toBeNull();
    const message = signer.handleLocalPacket("chat_message", {
      message: "unsigned",
      timestamp: TIMESTAMP,
      salt: 1n,
      signature: Buffer.alloc(256, 5),
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(message?.action).toBe("replace");
    if (message?.action === "replace") {
      expect(message.params.signature).toBeUndefined();
    }
    const second = signer.handleLocalPacket("chat_message", {
      message: "slashes",
      timestamp: TIMESTAMP,
      salt: 1n,
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(second?.action).toBe("replace");
    if (second?.action === "replace") {
      expect(second.params.signature).toBeUndefined();
    }
  });

  test("1.19.3+ against an offline-mode server skips the session update and signs nothing", () => {
    const signer = new ChatSigner({
      version: "1.20.5",
      senderUuid: SENDER_UUID,
      profileKeys: makeKeys(),
      server: { encrypted: false, serverUuid: OFFLINE_UUID },
    });
    expect(signer.signingActive).toBe(false);
    expect(signer.createSessionUpdateParams()).toBeNull();

    signer.handleUpstreamPacket("declare_commands", commandTree());
    const chat = signer.handleLocalPacket("chat_message", {
      message: "hello",
      timestamp: TIMESTAMP,
      salt: 7n,
      signature: Buffer.alloc(256, 9),
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(chat?.action).toBe("replace");
    if (chat?.action === "replace") {
      expect(chat.params.signature).toBeUndefined();
      expect(chat.params.offset).toBe(0);
      expect(chat.params.acknowledged).toEqual(Buffer.alloc(3));
    }

    expect(signer.handleLocalPacket("chat_command", { command: "say hi" })).toBeNull();
    expect(
      signer.handleLocalPacket("chat_command_signed", {
        command: "say hi",
        timestamp: TIMESTAMP,
        salt: 1n,
        argumentSignatures: [],
        messageCount: 0,
        acknowledged: Buffer.alloc(3),
      }),
    ).toEqual({ action: "replace", name: "chat_command", params: { command: "say hi" } });
    expect(signer.handleLocalPacket("chat_session_update", {})).toEqual({ action: "drop" });
    expect(signer.handleLocalPacket("message_acknowledgement", { count: 1 })).toEqual({
      action: "drop",
    });
  });

  test("1.19.3+ requires encryption and the account's own server-assigned UUID", () => {
    const keys = makeKeys();
    const { signatureV2: _signatureV2, ...keysWithoutSignatureV2 } = keys;
    const cases: Array<{
      label: string;
      server: { encrypted: boolean; serverUuid?: string };
      profileKeys?: ProfileKeys;
      active: boolean;
    }> = [
      {
        label: "encrypted with own UUID",
        server: { encrypted: true, serverUuid: SENDER_UUID },
        profileKeys: keys,
        active: true,
      },
      {
        label: "encrypted with undashed uppercase UUID",
        server: {
          encrypted: true,
          serverUuid: SENDER_UUID.replaceAll("-", "").toUpperCase(),
        },
        profileKeys: keys,
        active: true,
      },
      {
        label: "unencrypted with offline UUID",
        server: { encrypted: false, serverUuid: OFFLINE_UUID },
        profileKeys: keys,
        active: false,
      },
      {
        label: "unencrypted even with own UUID",
        server: { encrypted: false, serverUuid: SENDER_UUID },
        profileKeys: keys,
        active: false,
      },
      {
        label: "encrypted with offline UUID",
        server: { encrypted: true, serverUuid: OFFLINE_UUID },
        profileKeys: keys,
        active: false,
      },
      {
        label: "missing server UUID",
        server: { encrypted: true },
        profileKeys: keys,
        active: false,
      },
      {
        label: "missing signatureV2",
        server: ONLINE_SERVER,
        profileKeys: keysWithoutSignatureV2,
        active: false,
      },
      { label: "missing profile keys", server: ONLINE_SERVER, active: false },
    ];

    for (const entry of cases) {
      const signer = new ChatSigner({
        version: "1.20.5",
        senderUuid: SENDER_UUID,
        profileKeys: entry.profileKeys,
        server: entry.server,
      });
      expect(`${entry.label}: active=${signer.signingActive}`).toBe(
        `${entry.label}: active=${entry.active}`,
      );
      expect(`${entry.label}: session=${signer.createSessionUpdateParams() !== null}`).toBe(
        `${entry.label}: session=${entry.active}`,
      );
    }
  });

  test("setServerInfo applies upstream login facts once they are known", () => {
    const keys = makeKeys();
    const signer = new ChatSigner({
      version: "1.20.5",
      senderUuid: SENDER_UUID,
      profileKeys: keys,
    });
    expect(signer.signingActive).toBe(false);
    expect(signer.createSessionUpdateParams()).toBeNull();

    signer.setServerInfo({ encrypted: false, serverUuid: OFFLINE_UUID });
    expect(signer.signingActive).toBe(false);
    signer.setServerInfo({ encrypted: false, serverUuid: SENDER_UUID });
    expect(signer.signingActive).toBe(false);

    signer.setServerInfo(ONLINE_SERVER);
    expect(signer.signingActive).toBe(true);
    const session = signer.createSessionUpdateParams();
    expect(session).not.toBeNull();
    if (!session) return;

    const message = signer.handleLocalPacket("chat_message", {
      message: "online",
      timestamp: TIMESTAMP,
      salt: 3n,
      offset: 0,
      acknowledged: Buffer.alloc(3),
    });
    expect(message?.action).toBe("replace");
    if (message?.action !== "replace") return;
    const signable = buildChatSignableForTests("sessions", {
      senderUuid: SENDER_UUID,
      sessionUUID: session.sessionUUID as string,
      index: 0,
      message: "online",
      timestamp: TIMESTAMP,
      salt: 3n,
    });
    expect(
      ChatSigner.verifySignature(signable, message.params.signature as Buffer, keys.public),
    ).toBe(true);
  });
});
