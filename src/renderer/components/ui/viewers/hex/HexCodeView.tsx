import type { ByteRange, PacketFieldMap } from "@shared/contracts/models";
import type { ByteFieldLocation } from "@shared/protocol/fieldMap";
import { Binary, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { action } from "@/renderer/lib/platform/rpc";
import { HexViewer } from "./HexViewer.tsx";
import "./hex-code-view.css";

export interface HexCodeViewProps {
  /** Packet identifier used to fetch the complete bytes on demand. */
  packetId: number;
  /** Raw packet preview bytes as lowercase hex (already capped at 64 KiB by main). May be empty. */
  rawHex: string;
  /** True when the payload exceeds the 64 KiB preview limit. */
  truncated: boolean;
  /** Called with the complete hex dump once a truncated preview is rendered in full. */
  onFullHexLoaded?: (full: { hexDump: string; rawHex: string; byteLength: number }) => void;
  /** Sorted, non-overlapping search matches as raw payload byte ranges. Optional. */
  matches?: readonly ByteRange[];
  /** Index into `matches` of the current match to emphasize and scroll to; null/undefined = none. Optional. */
  activeMatchIndex?: number | null;
  /** Optional extra classes for the scroll container. */
  className?: string;
  /** Lazy field-to-byte map for linked highlighting and byte path tooltips. */
  fieldMap?: PacketFieldMap | null;
  /** Byte range of the currently linked decoded field (JSON hover/pin or byte hover). */
  linkedRange?: ByteRange | null;
  /** True when the linked field is pinned (stronger highlight). */
  linkedPinned?: boolean;
  /** Non-null when a newly linked field should scroll the hex view into view. */
  linkScrollRequest?: { id: number; byte: number } | null;
  /** Called when the pointer enters a byte cell (location is null when leaving). */
  onByteHoverField?: (location: ByteFieldLocation | null, byteIndex: number | null) => void;
  /** Called when a byte/ASCII cell is clicked to pin its field. */
  onBytePinField?: (location: ByteFieldLocation, byteIndex: number) => void;
}

type FullHex = { rawHex: string; byteLength: number };

/**
 * Hex viewer with search highlighting, match reveal, linked field highlighting
 * and byte-path tooltips. Normal previews render immediately; payloads cut off
 * at 64 KB show one warning first and fetch the complete raw bytes only after
 * the user chooses to render the full hex dump.
 */
export function HexCodeView({
  packetId,
  rawHex,
  truncated,
  onFullHexLoaded,
  matches,
  activeMatchIndex,
  className,
  fieldMap,
  linkedRange,
  linkedPinned,
  linkScrollRequest,
  onByteHoverField,
  onBytePinField,
}: HexCodeViewProps) {
  const [fullHex, setFullHex] = useState<FullHex | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const handleRenderFullHex = async () => {
    if (loading) return;
    setLoading(true);
    setLoadError(null);

    const result = await action("getPacketFullHex", { id: packetId });
    if (!result.ok) {
      setLoadError(result.error.message);
      setLoading(false);
      return;
    }

    setFullHex({ rawHex: result.data.rawHex, byteLength: result.data.byteLength });
    onFullHexLoaded?.(result.data);
    setLoading(false);
  };

  if (truncated && !fullHex) {
    return (
      <div className="px-4 pb-5 pt-3 sm:px-5">
        <div
          role="note"
          className="flex max-w-[640px] flex-col gap-3 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-amber-100">
                Hex preview truncated at 64 KB
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-amber-200/80">
                <span className="font-medium">Warning:</span> the packet payload exceeds the preview
                limit. Render the full hex dump to inspect every byte.
              </p>
              {loadError ? (
                <p role="alert" className="mt-1.5 break-words text-[11.5px] text-rose-300">
                  {loadError}
                </p>
              ) : null}
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            loading={loading}
            icon={loading ? undefined : <Binary className="size-3.5" aria-hidden="true" />}
            onClick={() => void handleRenderFullHex()}
            className="shrink-0 self-start border-amber-400/40 bg-amber-400/10 text-amber-100 hover:border-amber-300/60 hover:bg-amber-400/15 sm:self-auto"
          >
            {loading ? "Loading full hex…" : loadError ? "Try again" : "Allow & render full hex"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {fullHex ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-line/50 px-4 py-2 text-[11px] text-cream-faint sm:px-5">
          <Binary className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
          Full hex dump rendered — {fullHex.byteLength.toLocaleString()} bytes.
        </div>
      ) : null}
      <HexViewer
        rawHex={fullHex?.rawHex ?? rawHex}
        matches={matches}
        activeMatchIndex={activeMatchIndex}
        className={className}
        fieldMap={fieldMap}
        linkedRange={linkedRange}
        linkedPinned={linkedPinned}
        linkScrollRequest={linkScrollRequest}
        onByteHoverField={onByteHoverField}
        onBytePinField={onBytePinField}
      />
    </div>
  );
}
