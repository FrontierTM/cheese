import { describe, expect, test } from "bun:test";
import type { PacketDirection, PacketSummary, ProtocolState } from "@shared/contracts/models";
import { PacketActionsService } from "@/main/app/packets/PacketActionsService";
import type { PacketStore } from "@/main/capture/PacketStore";

function summary(overrides: Partial<PacketSummary> = {}): PacketSummary {
  return {
    id: 1,
    sessionId: 9,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 3,
    timestamp: 1,
    ...overrides,
  };
}

function setup(
  options: {
    stored?: { raw: Buffer; data: unknown; summary: PacketSummary } | undefined;
    summary?: PacketSummary | undefined;
    cleared?: number;
    resend?: (
      sessionId: number,
      state: ProtocolState,
      direction: PacketDirection,
      name: string,
      raw: Buffer,
    ) => { ok: true } | { ok: false; reason: string } | null;
  } = {},
) {
  const calls: string[] = [];
  const store = {
    delete: (id: number) => {
      calls.push(`delete:${id}`);
      return id === 1;
    },
    clear: () => {
      calls.push("clear");
      return options.cleared ?? 0;
    },
    getSummary: () => options.summary,
    getRaw: () => options.stored,
  } as unknown as PacketStore;
  const service = new PacketActionsService({
    packetStore: store,
    pruneEndedSessions: () => calls.push("prune"),
    resetCapturePolicyState: () => calls.push("reset-policy"),
    resend:
      options.resend ??
      ((sessionId) => {
        calls.push(`resend:${sessionId}`);
        return { ok: true };
      }),
  });
  return { service, calls };
}

describe("PacketActionsService", () => {
  test("validates and deletes packets", () => {
    const { service, calls } = setup();
    expect(service.deletePacket("1")).toMatchObject({
      ok: false,
      error: { code: "invalid_packet" },
    });
    expect(service.deletePacket(1)).toEqual({ ok: true, data: { deleted: true } });
    expect(calls).toEqual(["delete:1"]);
  });

  test("clears packets and resets capture state, pruning only when something was cleared", () => {
    const empty = setup({ cleared: 0 });
    expect(empty.service.clearPackets()).toEqual({ ok: true, data: { cleared: 0 } });
    expect(empty.calls).toEqual(["clear", "reset-policy"]);

    const nonEmpty = setup({ cleared: 3 });
    expect(nonEmpty.service.clearPackets()).toEqual({ ok: true, data: { cleared: 3 } });
    expect(nonEmpty.calls).toEqual(["clear", "prune", "reset-policy"]);
  });

  test("rejects invalid, metadata-only, missing, and unsuccessful resends", () => {
    expect(setup().service.resendPacket(null)).toMatchObject({
      ok: false,
      error: { code: "invalid_packet" },
    });
    const metadataOnly = setup({ summary: summary({ metadataOnly: true }) });
    expect(metadataOnly.service.resendPacket(1)).toMatchObject({
      ok: false,
      error: { code: "packet_payload_unavailable" },
    });
    const missing = setup({ summary: summary(), stored: undefined });
    expect(missing.service.resendPacket(1)).toMatchObject({
      ok: false,
      error: { code: "packet_not_found" },
    });
    const notListening = setup({
      summary: summary(),
      stored: { raw: Buffer.from([1]), data: {}, summary: summary() },
      resend: () => null,
    });
    expect(notListening.service.resendPacket(1)).toMatchObject({
      ok: false,
      error: { code: "not_listening" },
    });
    const refused = setup({
      summary: summary(),
      stored: { raw: Buffer.from([1]), data: {}, summary: summary() },
      resend: () => ({ ok: false, reason: "state changed" }),
    });
    expect(refused.service.resendPacket(1)).toMatchObject({
      ok: false,
      error: { code: "resend_unavailable", message: "state changed" },
    });
  });

  test("resends raw packet metadata and returns the session id", () => {
    const stored = { raw: Buffer.from([2]), data: {}, summary: summary({ sessionId: 42 }) };
    const sent: unknown[] = [];
    const { service } = setup({
      summary: summary({ sessionId: 42 }),
      stored,
      resend: (sessionId) => {
        sent.push(sessionId);
        return { ok: true };
      },
    });
    expect(service.resendPacket(1)).toEqual({ ok: true, data: { sessionId: 42 } });
    expect(sent).toEqual([42]);
  });
});
