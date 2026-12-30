import { sign as cryptoSign, verify as cryptoVerify, randomUUID } from "node:crypto";
import { loadVersionData, stripUuidDashes } from "@/main/protocol/catalog";
import type { ProfileKeys } from "@/main/proxy/upstreamEncryption";
import { commandArgumentTarget, type PlayerInfoLike, parseCommandTree } from "./chatCommandTree";
import {
  buildChainedSignable,
  buildLegacySignable,
  buildSessionsSignable,
} from "./chatSigningPayloads";
import {
  ChainedLastSeen,
  randomSalt,
  SessionLastSeen,
  toBigInt,
  toBuffer,
} from "./chatSigningState";

export interface ChatGeneratedPacket {
  name: string;
  params: Record<string, unknown>;
}

export type ChatLocalResult =
  { action: "drop" } | { action: "replace"; name: string; params: Record<string, unknown> };

/** Upstream login facts that decide whether a real client would sign chat. */
export interface ChatSignerServerInfo {
  /** True when the upstream connection negotiated login encryption. */
  encrypted: boolean;
  /** UUID the upstream server assigned in login success, if any. */
  serverUuid?: string;
}

export interface ChatSignerOptions {
  version: string;
  /** UUID the upstream server associates with the selected account. */
  senderUuid: string;
  profileKeys?: ProfileKeys;
  /**
   * Upstream login facts. Until `setServerInfo` is called, 1.19.3+ signing
   * stays inactive; 1.19/1.19.2 keep signing with profile keys because their
   * key travels in login_start.
   */
  server?: ChatSignerServerInfo;
}

/**
 * Per-session secure-chat state machine (Minecraft 1.19+): rewrites
 * serverbound chat/commands with the selected account's profile key, sends
 * the 1.19.3+ chat session update, tracks clientbound signed messages, and
 * emits message acknowledgements. Mirrors the signing payloads used by
 * minecraft-protocol's client chat plugin.
 */
export class ChatSigner {
  private readonly signedChat: boolean;
  private readonly chained: boolean;
  private readonly sessions: boolean;
  private readonly checksumFeature: boolean;
  private readonly separateCommand: boolean;
  private readonly senderUuid: string;
  private readonly profileKeys?: ProfileKeys;
  private keys?: ProfileKeys;
  private readonly sessionUUID = randomUUID();
  private readonly sessionLastSeen = new SessionLastSeen();
  private readonly chainedLastSeen = new ChainedLastSeen();
  private readonly signatureCache: Array<Buffer | undefined> = [];
  private signatureCacheIndex = 0;
  private sessionIndex = 0;
  private lastChatSignature?: Buffer;
  private lastChatPreview?: string;
  private commandTree: Record<string, [string, number]> = {};

  constructor(options: ChatSignerOptions) {
    const data = loadVersionData(options.version);
    this.signedChat = Boolean(data.supportFeature("signedChat"));
    this.chained = Boolean(data.supportFeature("chainedChatWithHashing"));
    this.sessions = Boolean(data.supportFeature("useChatSessions"));
    this.checksumFeature = Boolean(data.supportFeature("chatGlobalIndexAndChecksum"));
    this.separateCommand = Boolean(data.supportFeature("seperateSignedChatCommandPacket"));
    this.senderUuid = options.senderUuid.toLowerCase();
    this.profileKeys = options.profileKeys;
    this.keys = this.profileKeysForServer(options.server ?? { encrypted: false });
  }

  /**
   * Applies upstream login facts. A real 1.19.3+ client only opens a chat
   * session on an encrypted connection where the server assigned the
   * selected account's own UUID; offline-mode servers assign an offline UUID
   * and get no session update or signatures.
   */
  setServerInfo(info: ChatSignerServerInfo): void {
    this.keys = this.profileKeysForServer(info);
  }

  /** Whether outgoing chat/commands are signed with profile keys. */
  get signingActive(): boolean {
    return Boolean(this.keys);
  }

  private profileKeysForServer(info: ChatSignerServerInfo): ProfileKeys | undefined {
    if (!this.profileKeys) return undefined;
    if (!this.sessions) return this.profileKeys;
    if (!this.profileKeys.signatureV2) return undefined;
    if (!info.encrypted || !info.serverUuid) return undefined;
    return stripUuidDashes(info.serverUuid) === stripUuidDashes(this.senderUuid)
      ? this.profileKeys
      : undefined;
  }

  /** Chat session update to send after entering play on 1.19.3+, if possible. */
  createSessionUpdateParams(): Record<string, unknown> | null {
    if (!this.signedChat || !this.sessions || !this.keys?.signatureV2) return null;
    const publicKey =
      this.keys.publicDER ?? this.keys.public.export({ type: "spki", format: "der" });
    const expireTime = this.keys.expiresOn ? BigInt(this.keys.expiresOn.getTime()) : 0n;
    return {
      sessionUUID: this.sessionUUID,
      expireTime,
      publicKey,
      signature: this.keys.signatureV2,
    };
  }

  /** Build a chat message or command packet for a session action. */
  createGeneratedPacket(text: string): ChatGeneratedPacket {
    const timestamp = BigInt(Date.now());
    if (text.startsWith("/")) {
      const command = text.slice(1);
      if (!this.signedChat) return { name: "chat_command", params: { command } };
      const result = this.rewriteChatCommand(
        this.separateCommand ? "chat_command_signed" : "chat_command",
        { command, timestamp, salt: randomSalt(), argumentSignatures: [], signedPreview: false },
      );
      if (result?.action === "replace") return { name: result.name, params: result.params };
      return { name: "chat_command", params: { command } };
    }
    if (!this.signedChat) return { name: "chat_message", params: { message: text } };
    const result = this.rewriteChatMessage({
      message: text,
      timestamp,
      salt: randomSalt(),
      signedPreview: false,
    });
    if (result.action === "replace") return { name: result.name, params: result.params };
    return { name: "chat_message", params: { message: text } };
  }

  handleLocalPacket(name: string, data: unknown): ChatLocalResult | null {
    if (!this.signedChat) return null;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const packet = data as Record<string, unknown>;

    if (name === "chat_session_update") {
      return this.sessions ? { action: "drop" } : null;
    }

    if (name === "message_acknowledgement") {
      return this.sessions || this.chained ? { action: "drop" } : null;
    }

    if (name === "chat_message") {
      return this.rewriteChatMessage(packet);
    }

    if (name === "chat_command" || name === "chat_command_signed") {
      return this.rewriteChatCommand(name, packet);
    }

    return null;
  }

  handleUpstreamPacket(name: string, data: unknown): ChatGeneratedPacket | null {
    if (!this.signedChat || !data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    const packet = data as Record<string, unknown>;

    if (name === "declare_commands") {
      this.commandTree = parseCommandTree(packet as PlayerInfoLike);
      return null;
    }

    if (name === "chat_preview") {
      this.lastChatPreview = typeof packet.message === "string" ? packet.message : undefined;
      return null;
    }

    if (name === "player_chat" && this.sessions) {
      const signature = toBuffer(packet.signature);
      if (signature.length > 0) {
        this.signatureCache[this.signatureCacheIndex % 128] = signature;
        this.signatureCacheIndex += 1;
        if (this.sessionLastSeen.push(signature) && this.sessionLastSeen.pending > 64) {
          const count = this.sessionLastSeen.pending;
          this.sessionLastSeen.pending = 0;
          return { name: "message_acknowledgement", params: { count } };
        }
      }
      return null;
    }

    if (name === "player_chat" && this.chained) {
      const signature = toBuffer(packet.signature);
      const sender = typeof packet.senderUuid === "string" ? packet.senderUuid.toLowerCase() : "";
      if (signature.length > 0 && sender) {
        if (this.chainedLastSeen.push({ sender, signature })) {
          this.chainedLastSeen.pending += 1;
          if (this.chainedLastSeen.pending > 64) {
            const previousMessages = this.chainedLastSeen.previousMessages();
            this.chainedLastSeen.pending = 0;
            return {
              name: "message_acknowledgement",
              params: { previousMessages, lastRejectedMessage: null },
            };
          }
        }
      }
      return null;
    }

    if (name === "hide_message" && this.sessions) {
      const explicit = toBuffer(packet.signature);
      let signature = explicit.length > 0 ? explicit : undefined;
      if (!signature) {
        const id = Number(packet.id);
        if (Number.isInteger(id) && id >= 0 && id < 128) {
          signature = this.signatureCache[id];
        }
      }
      if (signature && signature.length > 0) this.sessionLastSeen.hide(signature);
    }
    return null;
  }

  private rewriteChatMessage(packet: Record<string, unknown>): ChatLocalResult {
    const message =
      typeof packet.message === "string" ? packet.message : String(packet.message ?? "");
    const timestamp = toBigInt(packet.timestamp, BigInt(Date.now()));
    const salt = toBigInt(packet.salt, 0n);

    if (this.sessions) {
      const pending = this.sessionLastSeen.pending;
      const { acknowledged, acknowledgements } = this.sessionLastSeen.getAcknowledgements();
      const checksum = this.checksumFeature ? this.sessionLastSeen.checksum() : undefined;
      const signature = this.keys
        ? this.signUseSessions(message, timestamp, salt, acknowledgements)
        : undefined;
      this.sessionLastSeen.pending = 0;
      const params: Record<string, unknown> = {
        message,
        timestamp,
        salt,
        signature,
        offset: pending,
        acknowledged,
      };
      if (checksum !== undefined) params.checksum = checksum;
      return { action: "replace", name: "chat_message", params };
    }

    if (this.chained) {
      const signedPreview = Boolean(packet.signedPreview);
      const preview = signedPreview ? this.lastChatPreview : undefined;
      const previousMessages = this.chainedLastSeen.previousMessages();
      const signature = this.keys
        ? this.signChained(message, timestamp, salt, preview)
        : Buffer.alloc(0);
      this.chainedLastSeen.pending = 0;
      return {
        action: "replace",
        name: "chat_message",
        params: {
          message,
          timestamp,
          salt,
          signature,
          signedPreview,
          previousMessages,
          lastRejectedMessage: null,
        },
      };
    }

    return {
      action: "replace",
      name: "chat_message",
      params: {
        message,
        timestamp,
        salt,
        signature: this.keys ? this.signLegacy(message, timestamp, salt) : Buffer.alloc(0),
        signedPreview: Boolean(packet.signedPreview),
      },
    };
  }

  private rewriteChatCommand(
    originalName: string,
    packet: Record<string, unknown>,
  ): ChatLocalResult | null {
    const command =
      typeof packet.command === "string" ? packet.command : String(packet.command ?? "");

    if (this.sessions) {
      if (this.separateCommand) {
        if (!this.keys) {
          if (originalName === "chat_command_signed") {
            return { action: "replace", name: "chat_command", params: { command } };
          }
          return null;
        }
        const timestamp = toBigInt(packet.timestamp, BigInt(Date.now()));
        const salt = packet.salt !== undefined ? toBigInt(packet.salt, 0n) : randomSalt();
        const pending = this.sessionLastSeen.pending;
        const { acknowledged, acknowledgements } = this.sessionLastSeen.getAcknowledgements();
        const checksum = this.checksumFeature ? this.sessionLastSeen.checksum() : undefined;
        const argumentSignatures = this.signaturesForCommand(
          command,
          timestamp,
          salt,
          acknowledgements,
        );
        this.sessionLastSeen.pending = 0;
        const params: Record<string, unknown> = {
          command,
          timestamp,
          salt,
          argumentSignatures,
          messageCount: pending,
          acknowledged,
        };
        if (checksum !== undefined) params.checksum = checksum;
        return { action: "replace", name: "chat_command_signed", params };
      }

      const timestamp = toBigInt(packet.timestamp, BigInt(Date.now()));
      const salt = toBigInt(packet.salt, 0n);
      const pending = this.sessionLastSeen.pending;
      const { acknowledged, acknowledgements } = this.sessionLastSeen.getAcknowledgements();
      const argumentSignatures = this.keys
        ? this.signaturesForCommand(command, timestamp, salt, acknowledgements)
        : [];
      this.sessionLastSeen.pending = 0;
      return {
        action: "replace",
        name: "chat_command",
        params: {
          command,
          timestamp,
          salt,
          argumentSignatures,
          messageCount: pending,
          acknowledged,
        },
      };
    }

    if (this.chained) {
      const timestamp = toBigInt(packet.timestamp, BigInt(Date.now()));
      const salt = toBigInt(packet.salt, 0n);
      const signedPreview = Boolean(packet.signedPreview);
      const preview = signedPreview ? this.lastChatPreview : undefined;
      const argumentSignatures = this.keys
        ? this.signaturesForCommand(command, timestamp, salt, undefined, preview)
        : [];
      const previousMessages = this.chainedLastSeen.previousMessages();
      this.chainedLastSeen.pending = 0;
      return {
        action: "replace",
        name: "chat_command",
        params: {
          command,
          timestamp,
          salt,
          argumentSignatures,
          signedPreview,
          previousMessages,
          lastRejectedMessage: null,
        },
      };
    }

    const timestamp = toBigInt(packet.timestamp, BigInt(Date.now()));
    const salt = toBigInt(packet.salt, 0n);
    const argumentSignatures = this.keys ? this.signaturesForCommand(command, timestamp, salt) : [];
    return {
      action: "replace",
      name: "chat_command",
      params: {
        command,
        timestamp,
        salt,
        argumentSignatures,
        signedPreview: Boolean(packet.signedPreview),
      },
    };
  }

  private signaturesForCommand(
    command: string,
    timestamp: bigint,
    salt: bigint,
    acknowledgements?: Buffer[],
    preview?: string,
  ): Array<{ argumentName: string; signature: Buffer }> {
    const target = commandArgumentTarget(this.commandTree, command);
    if (!target) return [];
    let signature: Buffer;
    if (this.sessions) {
      signature = this.signUseSessions(
        target.signableText,
        timestamp,
        salt,
        acknowledgements ?? [],
      );
    } else if (this.chained) {
      signature = this.signChained(target.signableText, timestamp, salt, preview);
    } else {
      signature = this.signLegacy(target.signableText, timestamp, salt);
    }
    return [{ argumentName: target.argumentName, signature }];
  }

  private signUseSessions(
    message: string,
    timestamp: bigint,
    salt: bigint,
    acknowledgements: Buffer[],
  ): Buffer {
    if (!this.keys) throw new Error("Chat signing requires profile keys.");
    const index = this.sessionIndex;
    this.sessionIndex += 1;
    const signable = buildSessionsSignable({
      senderUuid: this.senderUuid,
      sessionUUID: this.sessionUUID,
      index,
      message,
      timestamp,
      salt,
      acknowledgements,
    });
    return cryptoSign("RSA-SHA256", signable, this.keys.private);
  }

  private signChained(message: string, timestamp: bigint, salt: bigint, preview?: string): Buffer {
    if (!this.keys) throw new Error("Chat signing requires profile keys.");
    const signable = buildChainedSignable({
      senderUuid: this.senderUuid,
      message,
      timestamp,
      salt,
      preview,
      previousOwnSignature: this.lastChatSignature,
      previousSeen: this.chainedLastSeen.entries,
    });
    const signature = cryptoSign("RSA-SHA256", signable, this.keys.private);
    this.lastChatSignature = signature;
    return signature;
  }

  private signLegacy(message: string, timestamp: bigint, salt: bigint): Buffer {
    if (!this.keys) throw new Error("Chat signing requires profile keys.");
    const signable = buildLegacySignable({
      senderUuid: this.senderUuid,
      message,
      timestamp,
      salt,
    });
    const signature = cryptoSign("RSA-SHA256", signable, this.keys.private);
    this.lastChatSignature = signature;
    return signature;
  }

  /** Exposed for tests: verify a generated signature against the profile key. */
  static verifySignature(
    signable: Buffer,
    signature: Buffer,
    publicKey: ProfileKeys["public"],
  ): boolean {
    try {
      return cryptoVerify("RSA-SHA256", signable, publicKey, signature);
    } catch {
      return false;
    }
  }
}

export function buildChatSignableForTests(
  kind: "sessions" | "chained-hash" | "legacy",
  options: {
    senderUuid: string;
    sessionUUID?: string;
    index?: number;
    message: string;
    timestamp: bigint;
    salt: bigint;
    acknowledgements?: Buffer[];
    preview?: string;
    previousOwnSignature?: Buffer;
    previousSeen?: Array<{ sender: string; signature: Buffer }>;
  },
): Buffer {
  if (kind === "sessions") {
    return buildSessionsSignable({
      senderUuid: options.senderUuid,
      sessionUUID: options.sessionUUID ?? "",
      index: options.index ?? 0,
      message: options.message,
      timestamp: options.timestamp,
      salt: options.salt,
      acknowledgements: options.acknowledgements,
    });
  }
  if (kind === "legacy") {
    return buildLegacySignable(options);
  }
  return buildChainedSignable({
    ...options,
    previousSeen: options.previousSeen,
  });
}
