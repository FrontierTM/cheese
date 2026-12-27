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

const META_SEPARATOR = <span className="text-line-strong">·</span>;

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
      <div className="flex shrink-0 items-start gap-3 border-b border-line/70 px-4 pb-4 pt-4 sm:px-5">
        {stacked ? (
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface-2/70 px-2 text-[11.5px] font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Packets
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span
              className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-lg border",
                direction.tile,
              )}
              aria-hidden="true"
            >
              <DirectionIcon direction={summary.direction} className="size-4" />
            </span>
            <h2
              className="min-w-0 truncate text-[18px] font-semibold leading-tight tracking-[-0.02em] text-cream"
              title={summary.name}
            >
              {summary.name}
            </h2>
            <span className="rounded-md border border-line bg-surface-2/70 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-cream-dim">
              {formatPacketId(summary.packetId)}
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <DirectionChip direction={summary.direction} />
            <StateChip state={summary.state} />
            <span className="inline-flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums text-cream-faint">
              <span>Java {summary.version}</span>
              {META_SEPARATOR}
              <span title="Uncompressed payload size, including the packet ID">
                {formatBytes(summary.length)}
              </span>
              {META_SEPARATOR}
              <span title={formatDateTime(summary.timestamp)}>
                {formatClock(summary.timestamp)}
              </span>
              {META_SEPARATOR}
              <span title={`Session ${summary.sessionId}`}>Session {summary.sessionId}</span>
            </span>
            {metadataOnly ? (
              <span
                title="Captured at the Metadata detail level; raw payload and decoded fields were not retained"
                className="inline-flex items-center rounded-md border border-amber-400/25 bg-amber-400/[0.08] px-1.5 py-[3px] text-[10px] font-medium leading-none text-amber-200"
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
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-[3px] text-[10px] font-medium leading-none",
                  summary.codec.status === "ok"
                    ? "border-sky-400/25 bg-sky-400/[0.08] text-sky-300"
                    : "border-amber-400/30 bg-amber-400/[0.08] text-amber-200",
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
                className="inline-flex items-center rounded-md border border-line bg-surface-2/60 px-1.5 py-[3px] text-[10px] font-medium leading-none text-cream-dim"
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
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-[3px] text-[10px] font-medium leading-none",
                  validation.validity === "valid"
                    ? "border-mint/25 bg-mint/[0.08] text-mint"
                    : "border-rose-400/30 bg-rose-500/[0.08] text-rose-300",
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
          className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.06] px-3 py-2.5 text-[11.5px] leading-snug text-rose-100/90 sm:mx-5"
        >
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-rose-300" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-rose-100">
              Invalid packet{" "}
              <span className="font-normal text-rose-200/80">
                — raw bytes were forwarded unchanged.
              </span>
            </p>
            <p className="mt-0.5 break-words font-mono text-[10.5px] leading-relaxed text-rose-200/85">
              {validationDiagnostic}
            </p>
          </div>
        </div>
      ) : null}

      {metadataOnly ? (
        <div
          role="note"
          className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2.5 text-[11.5px] leading-snug text-amber-100/90 sm:mx-5"
        >
          <Info className="mt-px size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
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
