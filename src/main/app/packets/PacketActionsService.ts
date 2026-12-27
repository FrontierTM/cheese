import type { ActionResult, PacketDirection, ProtocolState } from "@shared/contracts/models";
import { fail, ok } from "@/main/actionResult";
import type { PacketStore } from "@/main/capture/PacketStore";
import { invalidPacketIdFailure, isValidPacketId, metadataOnlyFailure } from "./packetAccess";

type ResendOutcome = { ok: true } | { ok: false; reason: string };

export interface PacketActionsServiceOptions {
  packetStore: PacketStore;
  pruneEndedSessions: () => void;
  resetCapturePolicyState: () => void;
  resend: (
    sessionId: number,
    state: ProtocolState,
    direction: PacketDirection,
    name: string,
    raw: Buffer,
  ) => ResendOutcome | null;
}

/** Packet deletion/clear and resend validation delegated from the AppService facade. */
export class PacketActionsService {
  constructor(private readonly options: PacketActionsServiceOptions) {}

  deletePacket(id: unknown): ActionResult<{ deleted: boolean }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    return ok({ deleted: this.options.packetStore.delete(id) });
  }

  clearPackets(): ActionResult<{ cleared: number }> {
    const cleared = this.options.packetStore.clear();
    if (cleared > 0) this.options.pruneEndedSessions();
    this.options.resetCapturePolicyState();
    return ok({ cleared });
  }

  resendPacket(id: unknown): ActionResult<{ sessionId: number }> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const unavailable = metadataOnlyFailure<{ sessionId: number }>(this.options.packetStore, id);
    if (unavailable) return unavailable;
    const stored = this.options.packetStore.getRaw(id);
    if (!stored) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before it could be resent.",
      );
    }
    const result = this.options.resend(
      stored.summary.sessionId,
      stored.summary.state,
      stored.summary.direction,
      stored.summary.name,
      stored.raw,
    );
    if (result === null) {
      return fail(
        "not_listening",
        "Proxy is not listening",
        "Start listening and join a server before resending a packet.",
      );
    }
    if (!result.ok) {
      return fail("resend_unavailable", "Could not resend packet", result.reason);
    }
    return ok({ sessionId: stored.summary.sessionId });
  }
}
