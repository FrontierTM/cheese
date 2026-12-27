import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useEventListener } from "usehooks-ts";
import {
  clampMonitorListWidth,
  MONITOR_SPLIT_KEYBOARD_STEP,
  type MonitorSplitBounds,
  monitorListWidthFromPointer,
  monitorListWidthPercent,
} from "@/renderer/lib/monitor/monitorSplit";
import { cn } from "@/renderer/lib/ui/cn";

interface DragState {
  pointerId: number;
  startX: number;
  startWidth: number;
  latestWidth: number;
  moved: boolean;
}

export interface MonitorSplitHandleProps {
  /** Current resolved packet-list width in CSS pixels. */
  width: number;
  containerWidth: number;
  bounds: MonitorSplitBounds;
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
  onCancel: () => void;
  onReset: () => void;
}

/**
 * Draggable list/detail divider with pointer capture, keyboard resizing
 * (arrows/Home/End), Escape cancel, and double-click reset.
 */
export function MonitorSplitHandle({
  width,
  containerWidth,
  bounds,
  onPreview,
  onCommit,
  onCancel,
  onReset,
}: MonitorSplitHandleProps) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    if (!dragging) return;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [dragging]);

  // Escape cancels a drag even if focus stayed elsewhere during pointer capture.
  useEventListener("keydown", (event) => {
    if (!dragging || event.key !== "Escape") return;
    const drag = dragRef.current;
    if (!drag) return;
    event.preventDefault();
    dragRef.current = null;
    setDragging(false);
    onCancel();
  });

  const stopDragging = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (commit && drag.moved) onCommit(drag.latestWidth);
    else onCancel();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || containerWidth <= 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      latestWidth: width,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = monitorListWidthFromPointer(
      drag.startWidth,
      event.clientX - drag.startX,
      containerWidth,
    );
    if (next !== drag.startWidth) drag.moved = true;
    drag.latestWidth = next;
    onPreview(next);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    switch (event.key) {
      case "ArrowLeft":
        next = clampMonitorListWidth(width - MONITOR_SPLIT_KEYBOARD_STEP, containerWidth);
        break;
      case "ArrowRight":
        next = clampMonitorListWidth(width + MONITOR_SPLIT_KEYBOARD_STEP, containerWidth);
        break;
      case "Home":
        next = bounds.min;
        break;
      case "End":
        next = bounds.max;
        break;
      default:
        break;
    }
    if (next === null) return;
    event.preventDefault();
    if (next !== width && containerWidth > 0) onCommit(next);
  };

  const percent = monitorListWidthPercent(width, containerWidth);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize packet list and detail panels"
      aria-controls="monitor-list-panel monitor-detail-panel"
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={width}
      aria-valuetext={`${percent}% packet list`}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => stopDragging(event, true)}
      onPointerCancel={(event) => stopDragging(event, false)}
      onLostPointerCapture={(event) => stopDragging(event, false)}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      className={cn(
        "group relative z-10 w-[7px] shrink-0 touch-none cursor-col-resize bg-surface-2/35 outline-none",
        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/60",
        dragging && "bg-cheese/10",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors",
          dragging ? "bg-cheese" : "bg-line group-hover:bg-cheese/70 group-focus-visible:bg-cheese",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute left-1/2 top-1/2 flex h-9 w-[5px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-[3px] rounded-full border border-line-strong bg-surface-3 opacity-0 shadow-sm transition-opacity",
          "group-hover:opacity-100 group-focus-visible:opacity-100",
          dragging && "border-cheese/50 opacity-100",
        )}
      >
        <span className="size-[2px] rounded-full bg-cream-faint" />
        <span className="size-[2px] rounded-full bg-cream-faint" />
        <span className="size-[2px] rounded-full bg-cream-faint" />
      </span>
    </div>
  );
}
