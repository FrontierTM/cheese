import type { PacketSummary, PacketValidation } from "@shared/contracts/models";
import { ArrowLeft, Braces, Check, Info, TriangleAlert } from "lucide-react";
import {
  DirectionChip,
  DirectionIcon,
  PacketProvenanceChip,
  StateChip,
} from "@/renderer/components/ui/feedback/Badges";
import { DIRECTION_META } from "@/renderer/lib/packets/protocol";
import {
  formatBytes,
  formatClock,
  formatDateTime,
  formatPacketId,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";

export interface PacketDetailHeaderProps {
  summary: PacketSummary;
  stacked: boolean;
  validation?: PacketValidation;
  validationDiagnostic: string;
  metadataOnly: boolean;
  onBack: () => void;
}

export function PacketDetailHeader({
  summary,
  stacked,
  validation,
  validationDiagnostic,
  metadataOnly,
  onBack,
}: PacketDetailHeaderProps) {
  const direction = DIRECTION_META[summary.direction];

  return (
    <>
      <div className="flex shrink-0 items-start gap-3 border-b border-line px-4 py-3.5 sm:px-5">
        {stacked ? (
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 text-caption font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Packets
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <DirectionIcon
              direction={summary.direction}
              className={cn("size-4 shrink-0", direction.text)}
            />
            <h2
              className="min-w-0 truncate text-heading font-semibold text-cream"
              title={summary.name}
            >
              {summary.name}
            </h2>
            <span className="font-mono text-caption text-cream-faint">
              {formatPacketId(summary.packetId)}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <DirectionChip direction={summary.direction} />
            <StateChip state={summary.state} />
            <span className="inline-flex flex-wrap items-center gap-x-1.5 font-mono text-caption tabular-nums text-cream-faint">
              <span>Java {summary.version}</span>
              <span>·</span>
              <span title="Uncompressed payload size, including the packet ID">
                {formatBytes(summary.length)}
              </span>
              <span>·</span>
              <span title={formatDateTime(summary.timestamp)}>
                {formatClock(summary.timestamp)}
              </span>
              <span>·</span>
              <span title={`Session ${summary.sessionId}`}>Session {summary.sessionId}</span>
            </span>
            {metadataOnly ? (
              <span
                title="Captured at the Metadata detail level; raw payload and decoded fields were not retained"
                className="text-caption font-medium text-amber-200"
              >
                Metadata only
              </span>
            ) : null}
            {summary.codec ? (
              <span
                title={
                  summary.codec.status === "error"
                    ? `${summary.codec.label}: ${summary.codec.error ?? "decode failed"}`
                    : `Decoded by ${summary.codec.label} (${summary.codec.source} codec)`
                }
                className={cn(
                  "inline-flex items-center gap-1 text-caption font-medium",
                  summary.codec.status === "ok" ? "text-sky-300" : "text-amber-200",
                )}
              >
                <Braces className="size-3" aria-hidden="true" />
                {summary.codec.status === "ok"
                  ? `Codec · ${summary.codec.label}`
                  : `Codec error · ${summary.codec.label}`}
              </span>
            ) : summary.channel ? (
              <span
                title="No codec matches this custom payload channel"
                className="text-caption text-cream-faint"
              >
                Undecoded payload
              </span>
            ) : null}
            <PacketProvenanceChip provenance={summary.provenance} />
            {validation ? (
              <span
                title={
                  validation.validity === "valid"
                    ? "Decoded packet re-encodes byte-for-byte to the captured payload"
                    : validationDiagnostic
                }
                className={cn(
                  "inline-flex items-center gap-1 text-caption font-medium",
                  validation.validity === "valid" ? "text-mint" : "text-rose-300",
                )}
              >
                {validation.validity === "valid" ? (
                  <Check className="size-3" aria-hidden="true" />
                ) : (
                  <TriangleAlert className="size-3" aria-hidden="true" />
                )}
                {validation.validity === "valid" ? "Valid" : "Invalid"}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {validation?.validity === "invalid" ? (
        <div
          role="note"
          className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-md border border-rose-400/30 bg-rose-500/[0.06] px-3 py-2.5 text-label leading-snug text-rose-100/90 sm:mx-5"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-rose-100">
              Invalid packet{" "}
              <span className="font-normal text-rose-200/80">
                — raw bytes were forwarded unchanged.
              </span>
            </p>
            <p className="mt-0.5 break-words font-mono text-caption leading-relaxed text-rose-200/85">
              {validationDiagnostic}
            </p>
          </div>
        </div>
      ) : null}

      {metadataOnly ? (
        <div
          role="note"
          className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-md border border-amber-400/30 bg-amber-400/[0.05] px-3 py-2.5 text-label leading-snug text-amber-100/90 sm:mx-5"
        >
          <Info className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-amber-100">Payload not retained</p>
            <p className="mt-0.5 text-amber-200/85">
              This packet was captured at the Metadata detail level, so only its summary is stored.
              Hex, JSON, Strings, content search, field maps, Save, and Resend are unavailable.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
