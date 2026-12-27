import type { ActionResult } from "@shared/contracts/models";
import { fail } from "@/main/actionResult";
import type { PacketStore } from "@/main/capture/PacketStore";

export function isValidPacketId(id: unknown): id is number {
  return typeof id === "number" && Number.isFinite(id);
}

export function invalidPacketIdFailure<T>(): ActionResult<T> {
  return fail("invalid_packet", "Invalid packet", "The packet identifier is invalid.");
}

/** Reject payload-dependent actions for packets stored at the metadata-only detail level. */
export function metadataOnlyFailure<T>(
  packetStore: PacketStore,
  id: number,
): ActionResult<T> | null {
  const summary = packetStore.getSummary(id);
  if (!summary?.metadataOnly) return null;
  return fail(
    "packet_payload_unavailable",
    "Payload not retained",
    "This packet was captured at the Metadata detail level, so its raw bytes and decoded fields were dropped.",
    "Capture it again at Full detail to inspect bytes, render JSON, map fields, save, or resend it.",
  );
}
