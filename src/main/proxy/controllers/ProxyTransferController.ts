import type { AppError, ProtocolState } from "@shared/contracts/models";
import { supportsTransfer } from "@/main/protocol/catalog";
import type {
  RedirectEndpoint,
  TransferAuthorizationDetails,
  TransferVerdict,
} from "./proxySessionTypes";
import {
  buildTransferAuthorizationDetails,
  parseTransferDestination,
  rewriteTransferPacket,
  type TransferDestination,
} from "./proxyTransferHelpers";

interface PendingTransferDelivery {
  state: "configuration" | "play";
  host: string;
  port: number;
  data: Record<string, unknown>;
}

export interface ProxyTransferHost {
  version: string;
  sessionId: number;
  targetHost: string;
  targetPort: number;
  localAddress?: string;
  authorizeTransfer?: (request: TransferAuthorizationDetails) => Promise<TransferVerdict>;
  createTransferRedirect?: (
    targetHost: string,
    targetPort: number,
    localAddress: string | undefined,
  ) => Promise<RedirectEndpoint | null>;
  isActive: () => boolean;
  localState: () => ProtocolState;
  kickLocal: (message: string) => void;
  reportError: (error: AppError) => void;
  forwardOriginalTransfer: (
    raw: Buffer,
    state: "configuration" | "play",
    data: Record<string, unknown>,
  ) => void;
  serializeLocalTransfer: (rewritten: Record<string, unknown>) => Buffer;
  deliverRewrittenTransfer: (
    raw: Buffer,
    state: "configuration" | "play",
    rewritten: Record<string, unknown>,
  ) => void;
}

/** Transfer redirect flow: parse, authorize, select a redirect endpoint, and rewrite delivery. */
export class ProxyTransferController {
  private inFlightState = false;
  private forwardedState = false;
  private pendingDelivery: PendingTransferDelivery | undefined;

  constructor(private readonly host: ProxyTransferHost) {}

  get inFlight(): boolean {
    return this.inFlightState;
  }

  get forwarded(): boolean {
    return this.forwardedState;
  }

  get blocking(): boolean {
    return this.inFlightState || this.forwardedState;
  }

  begin(state: "configuration" | "play", data: unknown, raw: Buffer): void {
    if (!supportsTransfer(this.host.version) || this.inFlightState || this.forwardedState) {
      return;
    }
    const destination = parseTransferDestination(data);
    if (!destination) {
      this.host.kickLocal("The server sent an invalid transfer destination.");
      return;
    }

    this.inFlightState = true;
    void this.resolve(state, destination, raw);
  }

  private async resolve(
    state: "configuration" | "play",
    destination: TransferDestination,
    originalRaw: Buffer,
  ): Promise<void> {
    const { host, port, packet } = destination;
    let verdict: TransferVerdict = "deny";
    if (this.host.authorizeTransfer) {
      try {
        verdict = await this.host.authorizeTransfer(
          buildTransferAuthorizationDetails({
            sessionId: this.host.sessionId,
            version: this.host.version,
            state,
            host,
            port,
            fromHost: this.host.targetHost,
            fromPort: this.host.targetPort,
            timestamp: Date.now(),
          }),
        );
      } catch {
        verdict = "deny";
      }
    }
    if (!this.host.isActive()) return;

    if (verdict !== "allow") {
      this.host.kickLocal(`Cheese blocked the transfer to ${host}:${port}.`);
      return;
    }

    if (!this.host.createTransferRedirect) {
      this.host.kickLocal("Cheese could not redirect this transfer through the proxy.");
      return;
    }

    let redirect: RedirectEndpoint | null = null;
    try {
      redirect = await this.host.createTransferRedirect(host, port, this.host.localAddress);
    } catch {
      redirect = null;
    }
    if (!this.host.isActive()) return;

    if (!redirect) {
      // If the temporary redirect listener could not bind, let the client follow
      // the server's original destination directly instead of hanging.
      this.host.reportError({
        code: "transfer_redirect_failed",
        title: "Could not keep transfer on the proxy",
        message: `Cheese could not open a local redirect endpoint for ${host}:${port}.`,
        hint: "The client will follow the server's original transfer address directly.",
      });
      this.forwardedState = true;
      this.host.forwardOriginalTransfer(originalRaw, state, packet);
      return;
    }

    this.pendingDelivery = {
      state,
      host: redirect.host,
      port: redirect.port,
      data: packet,
    };
    this.deliverPending();
  }

  deliverPending(): void {
    const pending = this.pendingDelivery;
    if (!pending || !this.host.isActive()) return;
    if (this.host.localState() !== pending.state) return;

    const rewritten = rewriteTransferPacket(pending.data, pending.host, pending.port);
    let raw: Buffer;
    try {
      raw = this.host.serializeLocalTransfer(rewritten);
    } catch (error) {
      this.pendingDelivery = undefined;
      this.host.reportError({
        code: "transfer_redirect_failed",
        title: "Could not rewrite transfer packet",
        message: "Cheese could not encode the redirected transfer packet.",
        context: error instanceof Error ? error.message : String(error),
      });
      this.host.kickLocal("Cheese could not redirect this transfer.");
      return;
    }

    this.pendingDelivery = undefined;
    this.forwardedState = true;
    this.host.deliverRewrittenTransfer(raw, pending.state, rewritten);
  }
}
