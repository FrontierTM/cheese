import type {
  PacketProvenance,
  PacketProvenanceKind,
  PacketProvenanceReason,
} from "@shared/contracts/models";

/** Provenance of a packet forwarded byte-for-byte from the opposite endpoint. */
export const RELAYED_PACKET: PacketProvenance = { kind: "relayed" };

/** Creates provenance for a packet Cheese produced itself, such as a protocol response. */
export function proxyGenerated(reason: PacketProvenanceReason): PacketProvenance {
  return { kind: "proxy_generated", reason };
}

/** Creates provenance for a peer packet Cheese re-encoded with changed fields. */
export function proxyRewritten(reason: PacketProvenanceReason): PacketProvenance {
  return { kind: "proxy_rewritten", reason };
}

export const PROVENANCE_KIND_LABELS: Record<PacketProvenanceKind, string> = {
  relayed: "Relayed",
  proxy_generated: "Proxy generated",
  proxy_rewritten: "Proxy rewritten",
};

export const PROVENANCE_REASON_LABELS: Record<PacketProvenanceReason, string> = {
  handshake: "Upstream handshake",
  login_start: "Login start",
  login_acknowledged: "Login acknowledged",
  spoofed_uuid: "Spoofed UUID",
  chat_session: "Chat session update",
  chat_signing: "Chat signing",
  chat_acknowledgement: "Chat acknowledgement",
  transfer_redirect: "Transfer redirect",
  script_sent: "Script packet",
  script_rewritten: "Script rewrite",
  intercept_rewritten: "Intercept edit",
  session_control: "Session control",
  client_injection: "Clientbound injection",
  raw_injection: "Raw payload injection",
};

/** Short label for a detail-header badge; empty for relayed packets. */
export function provenanceBadgeLabel(provenance: PacketProvenance): string {
  if (provenance.kind === "relayed") return "";
  return `${PROVENANCE_KIND_LABELS[provenance.kind]} · ${PROVENANCE_REASON_LABELS[provenance.reason]}`;
}

/** Tooltip explaining who produced the packet and why. */
export function describePacketProvenance(provenance: PacketProvenance): string {
  if (provenance.kind === "relayed") {
    return "Relayed unchanged between client and server";
  }
  const verb = provenance.kind === "proxy_generated" ? "Generated" : "Rewritten";
  return `${verb} by Cheese — ${PROVENANCE_REASON_LABELS[provenance.reason]}`;
}

/** Extra metadata-search terms for non-relayed packets; empty for relayed ones. */
export function packetProvenanceSearchText(provenance: PacketProvenance): string {
  if (provenance.kind === "relayed") return "";
  return [
    provenance.kind,
    PROVENANCE_KIND_LABELS[provenance.kind],
    provenance.reason,
    PROVENANCE_REASON_LABELS[provenance.reason],
  ].join(" ");
}
