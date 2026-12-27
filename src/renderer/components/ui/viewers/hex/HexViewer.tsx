import type { ByteRange, PacketFieldMap } from "@shared/contracts/models";
import { type ByteFieldLocation, buildFieldMapIndex } from "@shared/protocol/fieldMap";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { BytePathTooltip, BytePathTooltipContent } from "./HexByteTooltip.tsx";
import { HexRow } from "./HexRow.tsx";
import { BYTES_PER_ROW, OVERSCAN, parseRawHex, ROW_HEIGHT } from "./hexViewerModel.ts";

export interface HexViewerProps {
  rawHex: string;
  matches?: readonly ByteRange[];
  activeMatchIndex?: number | null;
  className?: string;
  fieldMap?: PacketFieldMap | null;
  linkedRange?: ByteRange | null;
  linkedPinned?: boolean;
  linkScrollRequest?: { id: number; byte: number } | null;
  onByteHoverField?: (location: ByteFieldLocation | null, byteIndex: number | null) => void;
  onBytePinField?: (location: ByteFieldLocation, byteIndex: number) => void;
}

/**
 * Virtualized hexadecimal dump of raw payload bytes: 16-byte rows with a
 * 6-digit offset, four 4-byte groups and a linked ASCII gutter. Search matches
 * and the active match are highlighted, and the active/first match scrolls into
 * view. Linked decoded fields light up their bytes and hovering a byte shows
 * its JSON field path.
 */
export function HexViewer({
  rawHex,
  matches,
  activeMatchIndex,
  className,
  fieldMap,
  linkedRange,
  linkedPinned = false,
  linkScrollRequest,
  onByteHoverField,
  onBytePinField,
}: HexViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [hoveredByte, setHoveredByte] = useState<number | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<{ x: number; y: number } | null>(null);

  const payload = useMemo(() => parseRawHex(rawHex), [rawHex]);
  const fieldIndex = useMemo(() => buildFieldMapIndex(fieldMap ?? null), [fieldMap]);
  const matchList = matches && matches.length > 0 ? matches : undefined;
  const byteLength = payload.status === "ready" ? payload.byteLength : 0;
  const rowCount = Math.ceil(byteLength / BYTES_PER_ROW);

  const activeRange = useMemo(() => {
    if (!matchList || activeMatchIndex === null || activeMatchIndex === undefined) return null;
    if (!Number.isInteger(activeMatchIndex) || activeMatchIndex < 0) return null;
    return matchList[activeMatchIndex] ?? null;
  }, [matchList, activeMatchIndex]);

  const activeStart = activeRange ? activeRange.start : null;
  const activeEnd = activeRange ? activeRange.end : null;
  const activeMatchValid = activeRange !== null;
  const firstMatchStart = matchList?.[0]?.start ?? null;
  const linkedStart = linkedRange ? linkedRange.start : null;
  const linkedEnd = linkedRange ? linkedRange.end : null;

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  });

  // Scroll only when the payload, the active match or the selected match range changes.
  useEffect(() => {
    if (payload.status !== "ready") return;
    const targetByte = activeMatchValid ? activeStart : firstMatchStart;
    if (targetByte === null) return;
    const clampedByte = Math.min(Math.max(targetByte, 0), payload.byteLength - 1);
    const targetRow = Math.floor(clampedByte / BYTES_PER_ROW);
    virtualizer.scrollToIndex(targetRow, { align: "center" });
  }, [payload, activeMatchValid, activeStart, firstMatchStart, virtualizer]);

  // Scroll to a linked field when the link came from JSON hover/pin (the parent
  // only mints a new request object for those events, not for byte hover).
  useEffect(() => {
    if (payload.status !== "ready" || !linkScrollRequest) return;
    if (linkScrollRequest.byte < 0 || linkScrollRequest.byte >= payload.byteLength) return;
    const targetRow = Math.floor(linkScrollRequest.byte / BYTES_PER_ROW);
    virtualizer.scrollToIndex(targetRow, { align: "center" });
  }, [payload, linkScrollRequest, virtualizer]);

  const handleHoverByte = useCallback(
    (byteIndex: number, clientX: number, clientY: number) => {
      setHoveredByte((current) => (current === byteIndex ? current : byteIndex));
      setHoverAnchor({ x: clientX, y: clientY });
      onByteHoverField?.(fieldIndex.resolveByte(byteIndex), byteIndex);
    },
    [fieldIndex, onByteHoverField],
  );

  const handleLeaveRow = useCallback(() => {
    setHoveredByte(null);
    setHoverAnchor(null);
    onByteHoverField?.(null, null);
  }, [onByteHoverField]);

  const handlePinByte = useCallback(
    (byteIndex: number) => {
      onBytePinField?.(fieldIndex.resolveByte(byteIndex), byteIndex);
    },
    [fieldIndex, onBytePinField],
  );

  const hoveredLocation =
    hoveredByte !== null && payload.status === "ready" ? fieldIndex.resolveByte(hoveredByte) : null;

  return (
    // biome-ignore lint/a11y/useSemanticElements: the virtualized scroll container keeps an explicit region role on its scroll element
    <div
      ref={scrollRef}
      role="region"
      aria-label="Hex preview"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll region is focusable so keyboard users can scroll the hex dump
      tabIndex={0}
      data-hex-viewer=""
      className={cn("min-h-0 flex-1 overflow-auto", className)}
    >
      {payload.status === "empty" ? (
        <div className="hx-message">No bytes to display.</div>
      ) : payload.status === "invalid" ? (
        <div className="hx-message hx-message-error">Could not read these bytes.</div>
      ) : (
        <div className="hx-content" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const rowStart = virtualRow.index * BYTES_PER_ROW;
            const hoveredColumn =
              hoveredByte !== null &&
              hoveredByte >= rowStart &&
              hoveredByte < rowStart + BYTES_PER_ROW
                ? hoveredByte - rowStart
                : null;
            return (
              <HexRow
                key={virtualRow.key}
                rowStart={rowStart}
                rawHex={rawHex}
                byteLength={byteLength}
                matches={matchList}
                activeStart={activeStart}
                activeEnd={activeEnd}
                linkedStart={linkedStart}
                linkedEnd={linkedEnd}
                linkedPinned={linkedPinned}
                hoveredColumn={hoveredColumn}
                offsetY={virtualRow.start}
                onHoverByte={handleHoverByte}
                onPinByte={handlePinByte}
                onLeaveRow={handleLeaveRow}
              />
            );
          })}
        </div>
      )}
      {hoveredByte !== null && hoverAnchor && hoveredLocation && payload.status === "ready" ? (
        <BytePathTooltip anchor={hoverAnchor}>
          <BytePathTooltipContent
            byteIndex={hoveredByte}
            location={hoveredLocation}
            hasFieldMap={fieldIndex.fieldMap !== null}
            truncated={fieldIndex.fieldMap?.truncated ?? false}
          />
        </BytePathTooltip>
      ) : null}
    </div>
  );
}
