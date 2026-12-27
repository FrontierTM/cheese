import type { CustomPayloadDecoder } from "@shared/codecs";
import type {
  AppError,
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketValidation,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";
import type { ProfileKeys, SessionJoinClient } from "@/main/proxy/upstreamEncryption";

export interface SessionIdentity {
  mode: "offline" | "microsoft";
  username: string;
  uuid: string;
  profileId?: string;
  accessToken?: string;
  profileKeys?: ProfileKeys;
}

export interface CaptureRecordInput {
  sessionId: number;
  direction: PacketDirection;
  state: ProtocolState;
  version: string;
  packetId: number;
  name: string;
  /** Custom payload channel identifier, also appended to `name` after `|`. */
  channel?: string;
  /** Codec that matched this custom payload. */
  codec?: PacketCodecSummary;
  /** Omit for packets relayed unchanged from the opposite endpoint. */
  provenance?: PacketProvenance;
  /** Set when the base decoder could not parse the frame (raw bytes still relayed). */
  validity?: PacketValidity;
  diagnostic?: string;
  /** Immediate invalid-packet validation, cached by PacketStore. */
  validation?: PacketValidation;
  data: unknown;
  raw: Buffer;
  timestamp: number;
}

export type TransferVerdict = "allow" | "deny";

export interface TransferAuthorizationDetails {
  sessionId: number;
  version: string;
  state: "configuration" | "play";
  /** Destination requested by the upstream server. */
  host: string;
  port: number;
  /** Current proxy target server that sent the transfer packet. */
  fromHost: string;
  fromPort: number;
  timestamp: number;
}

export interface RedirectEndpoint {
  host: string;
  port: number;
}

export interface PacketInterceptInput {
  sessionId: number;
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  packetId: number;
  data: unknown;
  raw: Buffer;
  timestamp: number;
}

export type PacketInterceptDecision =
  { action: "allow" } | { action: "drop" } | { action: "replace"; raw: Buffer; data: unknown };

/** Hook invoked for every relayed packet before it is written to the target socket. */
export type PacketInterceptor = (input: PacketInterceptInput) => PacketInterceptDecision;

export interface ProxySessionOptions {
  sessionId: number;
  version: string;
  targetHost: string;
  targetPort: number;
  spoofHost?: string;
  spoofUuid?: string;
  forgeFml?: string;
  /** Re-sign secure chat/commands with the selected account when true (default). */
  chatSigning?: boolean;
  identity: SessionIdentity;

  capture(record: CaptureRecordInput): void;

  /** Optional payload codec resolver; built-in codecs are used when omitted. */
  decodeCustomPayload?: CustomPayloadDecoder;
  joinServer?: SessionJoinClient;

  /** Optional script packet interceptor; return allow to relay unchanged. */
  interceptPacket?: PacketInterceptor;

  authorizeTransfer?(request: TransferAuthorizationDetails): Promise<TransferVerdict>;

  createTransferRedirect?(
    targetHost: string,
    targetPort: number,
    localAddress: string | undefined,
  ): Promise<RedirectEndpoint | null>;

  onError(error: AppError): void;

  onEnd(): void;
}

export type ResendResult = { ok: true } | { ok: false; reason: string };
