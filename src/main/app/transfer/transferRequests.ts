import { randomUUID } from "node:crypto";
import type { TransferDecision, TransferRequest } from "@shared/contracts/models";
import type { TransferAuthorizationDetails, TransferVerdict } from "@/main/proxy/ProxySession";

const DEFAULT_TRANSFER_REQUEST_TIMEOUT_MS = 60_000;

interface PendingTransfer {
  request: TransferRequest;
  resolve: (verdict: TransferVerdict) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface TransferRequestBrokerOptions {
  onRequested: (request: TransferRequest) => void;
  onResolved: (requestId: string, decision: TransferDecision) => void;
  timeoutMs?: number;
  createId?: () => string;
}

/**
 * Holds server transfer prompts awaiting a renderer answer, with per-request
 * timeouts and centralized deny/allow-all settlement.
 */
export class TransferRequestBroker {
  private readonly pending = new Map<string, PendingTransfer>();
  private readonly timeoutMs: number;
  private readonly createId: () => string;

  constructor(private readonly options: TransferRequestBrokerOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TRANSFER_REQUEST_TIMEOUT_MS;
    this.createId = options.createId ?? randomUUID;
  }

  authorize(
    details: TransferAuthorizationDetails,
    policy: "ask" | "allow" | "deny",
  ): Promise<TransferVerdict> {
    if (policy === "allow") return Promise.resolve("allow");
    if (policy === "deny") return Promise.resolve("deny");

    const id = this.createId();
    const request: TransferRequest = { id, ...details };
    return new Promise<TransferVerdict>((resolve) => {
      const timer = setTimeout(() => {
        this.settle(id, "deny", "deny");
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.set(id, { request, resolve, timer });
      this.options.onRequested(request);
    });
  }

  has(requestId: string): boolean {
    return this.pending.has(requestId);
  }

  list(): TransferRequest[] {
    return [...this.pending.values()].map((pending) => ({ ...pending.request }));
  }

  /** Resolve one pending request; returns false when it already expired. */
  settle(requestId: string, verdict: TransferVerdict, decision: TransferDecision): boolean {
    const pending = this.pending.get(requestId);
    if (!pending) return false;
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    pending.resolve(verdict);
    this.options.onResolved(requestId, decision);
    return true;
  }

  settleAll(verdict: TransferVerdict, decision: TransferDecision): void {
    for (const requestId of [...this.pending.keys()]) {
      this.settle(requestId, verdict, decision);
    }
  }

  cancelSession(sessionId: number): void {
    for (const [requestId, pending] of [...this.pending]) {
      if (pending.request.sessionId === sessionId) {
        this.settle(requestId, "deny", "deny");
      }
    }
  }

  cancelAll(): void {
    this.settleAll("deny", "deny");
  }
}
