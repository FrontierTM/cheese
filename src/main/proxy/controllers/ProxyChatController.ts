import type { AppError, ProtocolState } from "@shared/contracts/models";
import type { ProtocolClient } from "@/main/protocol/catalog";
import type { ChatSigner } from "@/main/proxy/chat/chatSigning";
import { chatSigningError } from "./proxySessionErrors";

export type LocalChatDecision =
  | { kind: "forward" }
  | { kind: "drop" }
  | { kind: "replace"; name: string; params: Record<string, unknown>; raw: Buffer };

export interface ProxyChatHost {
  signer: ChatSigner | undefined;
  upstream: () => ProtocolClient | undefined;
  /** Whether the upstream connection negotiated login encryption. */
  upstreamEncrypted: () => boolean;
  localState: () => ProtocolState;
  upstreamState: () => ProtocolState;
  writeUpstream: (raw: Buffer) => void;
  serializeOn: (client: ProtocolClient, name: string, params: Record<string, unknown>) => Buffer;
  captureGenerated: (
    kind: "chat_session" | "chat_acknowledgement",
    name: string,
    raw: Buffer,
    params: Record<string, unknown>,
  ) => void;
  reportError: (error: AppError) => void;
}

/** Coordinates secure-chat session updates, chat rewriting, and acknowledgements. */
export class ProxyChatController {
  private sessionUpdateSent = false;

  constructor(private readonly host: ProxyChatHost) {}

  /**
   * Records the server-assigned login UUID together with the observed
   * encryption state so the signer can mirror the vanilla client: no profile
   * key signing or session update against offline-mode servers.
   */
  setServerIdentity(serverUuid: string | undefined): void {
    this.host.signer?.setServerInfo({
      encrypted: this.host.upstreamEncrypted(),
      serverUuid,
    });
  }

  /** Send the signed chat session update once both sides reach play. */
  sendSessionUpdateIfNeeded(): void {
    if (
      this.sessionUpdateSent ||
      !this.host.signer ||
      !this.host.upstream() ||
      this.host.upstreamState() !== "play" ||
      this.host.localState() !== "play"
    ) {
      return;
    }
    const params = this.host.signer.createSessionUpdateParams();
    if (!params) return;
    const upstream = this.host.upstream();
    if (!upstream) return;
    try {
      const raw = this.host.serializeOn(upstream, "chat_session_update", params);
      this.host.writeUpstream(raw);
      this.host.captureGenerated("chat_session", "chat_session_update", raw, params);
      this.sessionUpdateSent = true;
    } catch (error) {
      this.host.reportError(
        chatSigningError(
          "Could not start chat signing",
          "Cheese could not send the secure chat session update to the server.",
          error,
        ),
      );
    }
  }

  /** Decide whether an outgoing play packet is forwarded, dropped, or re-signed. */
  handleLocalPacket(name: string, data: unknown): LocalChatDecision {
    const action = this.host.signer?.handleLocalPacket(name, data);
    if (!action) return { kind: "forward" };
    if (action.action === "drop") return { kind: "drop" };
    const upstream = this.host.upstream();
    if (!upstream) return { kind: "forward" };
    try {
      const raw = this.host.serializeOn(upstream, action.name, action.params);
      return { kind: "replace", name: action.name, params: action.params, raw };
    } catch (error) {
      this.host.reportError(
        chatSigningError(
          "Could not sign chat packet",
          "Cheese could not re-sign the outgoing chat packet with the selected account.",
          error,
        ),
      );
      return { kind: "forward" };
    }
  }

  /** Process an incoming play packet and send any generated acknowledgement. */
  handleUpstreamPacket(name: string, data: unknown): void {
    const upstream = this.host.upstream();
    if (!this.host.signer || !upstream) return;
    try {
      const generated = this.host.signer.handleUpstreamPacket(name, data);
      if (!generated) return;
      const raw = this.host.serializeOn(upstream, generated.name, generated.params);
      this.host.writeUpstream(raw);
      this.host.captureGenerated("chat_acknowledgement", generated.name, raw, generated.params);
    } catch (error) {
      this.host.reportError(
        chatSigningError(
          "Could not acknowledge chat messages",
          "Cheese could not process an incoming signed chat packet.",
          error,
        ),
      );
    }
  }
}
