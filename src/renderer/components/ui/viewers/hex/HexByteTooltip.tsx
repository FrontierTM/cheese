import { autoUpdate, FloatingPortal, flip, offset, shift, useFloating } from "@floating-ui/react";
import { type ByteFieldLocation, formatHexOffset, formatJsonPath } from "@shared/protocol/fieldMap";
import { type ReactNode, useLayoutEffect } from "react";

interface TooltipContentProps {
  byteIndex: number;
  location: ByteFieldLocation;
  hasFieldMap: boolean;
  truncated: boolean;
}

export function BytePathTooltipContent({
  byteIndex,
  location,
  hasFieldMap,
  truncated,
}: TooltipContentProps) {
  if (!hasFieldMap) {
    return (
      <>
        <p className="hx-tooltip-path">Byte {formatHexOffset(byteIndex)}</p>
        <p className="hx-tooltip-meta">No field map is available for this packet.</p>
      </>
    );
  }

  if (location.kind === "field") {
    const length = location.range.end - location.range.start;
    return (
      <>
        <p className="hx-tooltip-path">{formatJsonPath(location.path)}</p>
        <p className="hx-tooltip-meta">
          byte {formatHexOffset(byteIndex)} · field {formatHexOffset(location.range.start)}–
          {formatHexOffset(location.range.end - 1)} · {length} {length === 1 ? "byte" : "bytes"}
          {truncated ? " · partial map" : ""}
        </p>
        <p className="hx-tooltip-hint">Click a byte to pin this field</p>
      </>
    );
  }

  if (location.kind === "packet_id") {
    return (
      <>
        <p className="hx-tooltip-path">packet_id</p>
        <p className="hx-tooltip-meta">
          byte {formatHexOffset(byteIndex)} · header {formatHexOffset(location.range.start)}–
          {formatHexOffset(location.range.end - 1)} · {location.range.end - location.range.start}{" "}
          {location.range.end - location.range.start === 1 ? "byte" : "bytes"}
        </p>
        <p className="hx-tooltip-hint">Click a byte to pin the packet id</p>
      </>
    );
  }

  return (
    <>
      <p className="hx-tooltip-path">unmapped byte</p>
      <p className="hx-tooltip-meta">
        byte {formatHexOffset(byteIndex)} · no decoded field covers this byte
        {truncated ? " · field map capped for large arrays" : ""}
      </p>
    </>
  );
}

export function BytePathTooltip({
  anchor,
  children,
}: {
  anchor: { x: number; y: number };
  children: ReactNode;
}) {
  const { refs, floatingStyles } = useFloating({
    open: true,
    placement: "bottom-start",
    strategy: "fixed",
    transform: false,
    whileElementsMounted: autoUpdate,
    middleware: [
      offset({ mainAxis: 16, alignmentAxis: 14 }),
      flip({ padding: 8, fallbackPlacements: ["top-start", "left-start", "top-end", "left-end"] }),
      shift({ padding: 8 }),
    ],
  });

  useLayoutEffect(() => {
    refs.setPositionReference({
      getBoundingClientRect: () => ({
        x: anchor.x,
        y: anchor.y,
        left: anchor.x,
        top: anchor.y,
        right: anchor.x,
        bottom: anchor.y,
        width: 0,
        height: 0,
      }),
    });
  }, [anchor.x, anchor.y, refs]);

  return (
    <FloatingPortal>
      <div ref={refs.setFloating} role="tooltip" className="hx-tooltip" style={floatingStyles}>
        {children}
      </div>
    </FloatingPortal>
  );
}
