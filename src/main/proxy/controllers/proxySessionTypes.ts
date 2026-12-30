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

/** Input passed to the interrupt gate; identical to the script interceptor input. */
export type PacketGateInput = PacketInterceptInput;

/** Decision returned by the gate; async decisions hold the packet in the intercept queue. */
export type PacketGateDecision = PacketInterceptDecision;

/**
 * Optional traffic gate invoked after script hooks and before a packet is
 * written and captured. Returning a promise pauses forwarding until it settles.
 */
export type PacketGate = (
  input: PacketGateInput,
) => PacketGateDecision | Promise<PacketGateDecision>;

/** Local client play packet input for filtering before relaying upstream. */
export interface LocalPlayPacketInput {
  version: string;
  name: string;
  data: unknown;
  raw: Buffer;
  timestamp: number;
}

export type LocalPlayPacketDecision = { action: "allow" } | { action: "drop" };

/** Optional hook that can suppress stale or conflicting local play packets. */
export type LocalPlayPacketFilter = (input: LocalPlayPacketInput) => LocalPlayPacketDecision;

export interface ProxySessionOptions {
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

  /** Optional interrupt gate; async decisions hold packets in FIFO order. */
  gatePacket?: PacketGate;

  /** Optional hook for suppressing conflicting client movement/look packets. */
  filterLocalPlayPacket?: LocalPlayPacketFilter;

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
