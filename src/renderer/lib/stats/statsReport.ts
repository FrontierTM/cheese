import type { PacketDirection } from "@shared/contracts/models";
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatPacketId,
  formatPacketRate,
  formatPercent,
  formatRate,
} from "@/renderer/lib/text/format";
import type { CaptureStats, DirectionStats } from "./statsTypes";

export interface StatsReportOptions {
  scopeLabel?: string;
  generatedAt?: number;
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function directionLabel(direction: PacketDirection): string {
  return direction === "incoming" ? "Server → Client" : "Client → Server";
}

/** Markdown report for the clipboard: overview, states, both packet tables, sessions. */
export function buildStatsReport(stats: CaptureStats, options: StatsReportOptions = {}): string {
  const scope = options.scopeLabel ?? "All sessions";
  const generatedAt = new Date(options.generatedAt ?? Date.now()).toISOString();
  const versions = [...new Set(stats.sessions.map((session) => session.version))];
  const versionText = versions.length === 0 ? "" : ` · Java ${versions.join(", ")}`;
  const lines: string[] = [];

  lines.push("# Cheese traffic stats", "");
  lines.push(`- Scope: ${scope}`);
  lines.push(`- Generated: ${generatedAt}`);
  if (stats.firstTimestamp !== null && stats.lastTimestamp !== null) {
    lines.push(
      `- Capture window: ${new Date(stats.firstTimestamp).toISOString()} → ${new Date(stats.lastTimestamp).toISOString()} (${formatDuration(stats.durationMs)})`,
    );
  } else {
    lines.push("- Capture window: empty");
  }
  lines.push(
    `- Totals: ${formatCount(stats.totalPackets)} packets · ${formatBytes(stats.totalBytes)}${versionText}`,
  );
  lines.push("");

  lines.push("## Overview", "");
  lines.push(
    `- Packets: ${formatCount(stats.totalPackets)} — incoming ${formatCount(stats.incoming.packets)} (${formatPercent(stats.incoming.packets, stats.totalPackets)}), outgoing ${formatCount(stats.outgoing.packets)} (${formatPercent(stats.outgoing.packets, stats.totalPackets)})`,
  );
  lines.push(
    `- Bandwidth: ${formatBytes(stats.totalBytes)} — incoming ${formatBytes(stats.incoming.bytes)} (${formatPercent(stats.incoming.bytes, stats.totalBytes)}), outgoing ${formatBytes(stats.outgoing.bytes)} (${formatPercent(stats.outgoing.bytes, stats.totalBytes)})`,
  );
  lines.push(
    `- Average rate: ${formatRate(stats.avgBytesPerSecond)} · ${stats.avgPacketsPerSecond.toFixed(1)} packets/s over a ${formatDuration(stats.rateWindowMs)} window`,
  );
  lines.push(`- Average packet size: ${formatBytes(Math.round(stats.avgPacketBytes))}`);
  lines.push(
    `- Packet size: median ${formatBytes(stats.sizePercentiles.p50)} · p90 ${formatBytes(stats.sizePercentiles.p90)} · p99 ${formatBytes(stats.sizePercentiles.p99)}`,
  );
  if (stats.largestPacket) {
    lines.push(
      `- Largest packet: ${escapeTableCell(stats.largestPacket.name)} · ${formatBytes(stats.largestPacket.length)} · ${directionLabel(stats.largestPacket.direction)} · packet #${stats.largestPacket.id}`,
    );
  }
  lines.push("");

  if (stats.states.length > 0) {
    lines.push("## Protocol states", "");
    lines.push("| State | Packets | Share | Bandwidth | Share |");
    lines.push("|:--|--:|--:|--:|--:|");
    for (const state of stats.states) {
      lines.push(
        `| ${state.label} | ${formatCount(state.packets)} | ${formatPercent(state.packets, stats.totalPackets)} | ${formatBytes(state.bytes)} | ${formatPercent(state.bytes, stats.totalBytes)} |`,
      );
    }
    lines.push("");
  }

  const directions: Array<{ heading: string; stats: DirectionStats }> = [
    { heading: "## Server → Client (incoming)", stats: stats.incoming },
    { heading: "## Client → Server (outgoing)", stats: stats.outgoing },
  ];
  for (const entry of directions) {
    const direction = entry.stats;
    lines.push(entry.heading, "");
    lines.push(
      "| Packet | ID | Count | Count/s | Share | Bandwidth | Bandwidth/s | Share | Avg size |",
    );
    lines.push("|:--|:--|--:|--:|--:|--:|--:|--:|--:|");
    lines.push(
      `| **Total** | | ${formatCount(direction.packets)} | ${formatPacketRate(direction.avgPacketsPerSecond)} | ${formatPercent(direction.packets, direction.packets)} | ${formatBytes(direction.bytes)} | ${formatRate(direction.avgBytesPerSecond)} | ${formatPercent(direction.bytes, direction.bytes)} | ${formatBytes(Math.round(direction.avgBytes))} |`,
    );
    for (const group of direction.groups) {
      lines.push(
        `| ${escapeTableCell(group.name)} | ${formatPacketId(group.packetId)} | ${formatCount(group.count)} | ${formatPacketRate(group.avgPacketsPerSecond)} | ${formatPercent(group.count, direction.packets)} | ${formatBytes(group.bytes)} | ${formatRate(group.avgBytesPerSecond)} | ${formatPercent(group.bytes, direction.bytes)} | ${formatBytes(Math.round(group.avgBytes))} |`,
      );
    }
    lines.push("");
  }

  if (stats.sessions.length > 0) {
    lines.push("## Sessions", "");
    lines.push("| Session | Version | Packets | Bandwidth | Share | Duration | Top packet |");
    lines.push("|--:|:--|--:|--:|--:|--:|:--|");
    for (const session of stats.sessions) {
      const top = session.topPacket
        ? `${escapeTableCell(session.topPacket.name)} ×${formatCount(session.topPacket.count)} (${directionLabel(session.topPacket.direction)})`
        : "—";
      lines.push(
        `| ${session.sessionId} | ${escapeTableCell(session.version)} | ${formatCount(session.packets)} | ${formatBytes(session.bytes)} | ${formatPercent(session.bytes, stats.totalBytes)} | ${formatDuration(session.durationMs)} | ${top} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
