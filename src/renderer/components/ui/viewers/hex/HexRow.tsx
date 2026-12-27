import type { ByteRange } from "@shared/contracts/models";
import { memo, type MouseEvent as ReactMouseEvent } from "react";
import {
  ASCII_FALLBACK,
  BYTES_PER_ROW,
  cellClassName,
  cellTitle,
  GROUP_SIZE,
  HEX_BYTES,
  type RowCell,
  readByte,
  rowMatchMask,
} from "./hexViewerModel.ts";

const GROUP_INDEXES = [0, 1, 2, 3] as const;
const SLOT_INDEXES = [0, 1, 2, 3] as const;
const COLUMN_INDEXES = Array.from({ length: BYTES_PER_ROW }, (_, index) => index);

export interface HexRowProps {
  rowStart: number;
  rawHex: string;
  byteLength: number;
  matches: readonly ByteRange[] | undefined;
  activeStart: number | null;
  activeEnd: number | null;
  linkedStart: number | null;
  linkedEnd: number | null;
  linkedPinned: boolean;
  hoveredColumn: number | null;
  offsetY: number;
  onHoverByte: (byteIndex: number, clientX: number, clientY: number) => void;
  onPinByte: (byteIndex: number) => void;
  onLeaveRow: () => void;
}

export const HexRow = memo(function HexRow({
  rowStart,
  rawHex,
  byteLength,
  matches,
  activeStart,
  activeEnd,
  linkedStart,
  linkedEnd,
  linkedPinned,
  hoveredColumn,
  offsetY,
  onHoverByte,
  onPinByte,
  onLeaveRow,
}: HexRowProps) {
  const rowByteCount = Math.min(BYTES_PER_ROW, byteLength - rowStart);
  const matchMask = rowMatchMask(matches, rowStart, rowByteCount);
  const hoveredGroup = hoveredColumn === null ? -1 : Math.floor(hoveredColumn / GROUP_SIZE);

  // Parse only this row's bytes, on demand as virtualized rows mount.
  const cells: (RowCell | null)[] = [];
  for (let column = 0; column < BYTES_PER_ROW; column++) {
    if (column >= rowByteCount) {
      cells.push(null);
      continue;
    }
    const byteIndex = rowStart + column;
    const byte = readByte(rawHex, byteIndex);
    const isActive =
      activeStart !== null &&
      activeEnd !== null &&
      byteIndex >= activeStart &&
      byteIndex < activeEnd;
    const isMatch = (matchMask & (1 << column)) !== 0;
    const isHovered = hoveredColumn === column;
    const isHoverPeer =
      !isHovered && hoveredGroup >= 0 && hoveredGroup === Math.floor(column / GROUP_SIZE);
    const isLinked =
      linkedStart !== null &&
      linkedEnd !== null &&
      byteIndex >= linkedStart &&
      byteIndex < linkedEnd;
    cells.push({
      byteIndex,
      hex: HEX_BYTES[byte] ?? "00",
      ascii: byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ASCII_FALLBACK,
      isMatch,
      isActive,
      isHovered,
      isHoverPeer,
      isLinked,
      isLinkedPinned: isLinked && linkedPinned,
    });
  }

  const offsetLabel = `${rowStart.toString(16).padStart(6, "0")}:`;
  const handleEnter = (byteIndex: number, event: ReactMouseEvent<HTMLElement>) => {
    onHoverByte(byteIndex, event.clientX, event.clientY);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: row hover clearing is a mouse-only visual aid; rows stay non-interactive for keyboard users
    <div
      className="hx-row"
      style={{ transform: `translateY(${offsetY}px)` }}
      onMouseLeave={onLeaveRow}
    >
      <span className="hx-offset">{offsetLabel}</span>
      <span className="hx-hex">
        {GROUP_INDEXES.map((groupIndex) => (
          <span className="hx-group" key={groupIndex}>
            {SLOT_INDEXES.map((slot) => {
              const column = groupIndex * GROUP_SIZE + slot;
              const cell = cells[column];
              if (!cell) {
                return <span className="hx-byte hx-empty" key={column} aria-hidden="true" />;
              }
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: byte hover linking is a mouse-only visual aid; the cells are not controls
                // biome-ignore lint/a11y/useKeyWithClickEvents: pinning bytes is a pointer convenience; the field map stays mouse-only like byte hover
                <span
                  className={cellClassName("hx-byte", cell)}
                  data-hover-peer={cell.isHoverPeer ? "" : undefined}
                  data-hovered={cell.isHovered ? "" : undefined}
                  key={column}
                  title={cellTitle(cell)}
                  onMouseEnter={(event) => handleEnter(cell.byteIndex, event)}
                  onClick={() => onPinByte(cell.byteIndex)}
                >
                  {cell.hex}
                </span>
              );
            })}
          </span>
        ))}
      </span>
      <span className="hx-ascii">
        {COLUMN_INDEXES.map((column) => {
          const cell = cells[column];
          if (!cell) {
            return <span className="hx-ascii-cell hx-empty" key={column} aria-hidden="true" />;
          }
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: ASCII hover linking is a mouse-only visual aid; the cells are not controls
            // biome-ignore lint/a11y/useKeyWithClickEvents: pinning bytes is a pointer convenience; the field map stays mouse-only like byte hover
            <span
              className={cellClassName("hx-ascii-cell", cell)}
              data-hovered={cell.isHovered ? "" : undefined}
              key={column}
              title={cellTitle(cell)}
              onMouseEnter={(event) => handleEnter(cell.byteIndex, event)}
              onClick={() => onPinByte(cell.byteIndex)}
            >
              {cell.ascii}
            </span>
          );
        })}
      </span>
    </div>
  );
});
