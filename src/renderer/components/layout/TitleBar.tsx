import { Minus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDebounceCallback, useEventListener } from "usehooks-ts";
import { CheeseMark } from "@/branding";
import { request } from "@/renderer/lib/platform/rpc";
import {
  getTitleBarOverlayState,
  subscribeTitleBarOverlay,
} from "@/renderer/lib/platform/titleBarOverlay";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

type WindowAction = "query" | "minimize" | "toggleMaximize" | "close";

const TITLEBAR_BUTTON =
  "inline-flex h-full w-[46px] items-center justify-center text-cream-dim outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cheese/60";

/** Custom in-app title bar: owns window dragging and the caption controls. */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const bootStatus = useAppStore((state) => state.bootStatus);
  const view = useAppStore((state) => state.view);
  const proxyStatus = useAppStore((state) => state.proxy.status);

  const stage = bootStatus !== "ready" ? "Starting" : view === "monitor" ? "Monitor" : "Setup";

  const controlSeq = useRef(0);
  const maxButtonRef = useRef<HTMLButtonElement | null>(null);
  const overlay = useSyncExternalStore(subscribeTitleBarOverlay, getTitleBarOverlayState);

  useEffect(() => {
    let frame = 0;
    const report = () => {
      frame = 0;
      const button = maxButtonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
      const next = {
        top: rect.top,
        right: Math.max(0, viewportWidth - rect.right),
        width: rect.width,
        height: rect.height,
      };
      void request("setTitleBarMaxOverlay", { rect: next }).catch(() => {
        // The native title-bar helper is optional outside the Windows shell.
      });
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(report);
    };
    schedule();
    const button = maxButtonRef.current;
    const observer = button ? new ResizeObserver(schedule) : null;
    if (button && observer) observer.observe(button);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, []);

  const control = useCallback(async (action: WindowAction) => {
    const seq = ++controlSeq.current;
    try {
      const result = await request("windowControl", { action });
      if (action !== "close" && seq === controlSeq.current) setMaximized(result.maximized);
    } catch {
      // Window controls are unavailable outside the Electrobun shell (for example in a browser preview).
    }
  }, []);

  const debouncedResizeQuery = useDebounceCallback(() => {
    void control("query");
  }, 120);
  useEventListener("resize", debouncedResizeQuery);

  useEffect(() => {
    void control("query");
  }, [control]);

  return (
    <header
      className={cn(
        "app-titlebar electrobun-webkit-app-region-drag relative z-[90] flex h-10 shrink-0 items-center justify-between",
        "border-b border-line/70 bg-ink/85 pl-2.5 text-cream backdrop-blur-xl select-none",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-surface-2/80">
          <CheeseMark size={15} title="Cheese" />
        </span>
        <span className="text-[12.5px] font-semibold leading-none tracking-[-0.01em] text-cream">
          Cheese
        </span>
        <span className="mx-0.5 h-3.5 w-px shrink-0 bg-line-strong/80" aria-hidden="true" />
        <span className="hidden truncate font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-cream-faint sm:inline">
          {stage}
        </span>
        {bootStatus === "ready" && proxyStatus === "listening" ? (
          <span className="hidden items-center gap-1.5 rounded-full border border-mint/25 bg-mint/[0.07] px-2 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.12em] text-mint/90 sm:inline-flex">
            <span className="size-1.5 rounded-full bg-mint shadow-[0_0_8px_rgba(58,217,165,0.7)]" />
            Live
          </span>
        ) : null}
      </div>

      <div className="flex-1 self-stretch" aria-hidden="true" />

      <div className="app-titlebar-controls electrobun-webkit-app-region-no-drag flex h-full shrink-0 items-stretch">
        <button
          type="button"
          title="Minimize"
          aria-label="Minimize window"
          onClick={() => void control("minimize")}
          className={cn(TITLEBAR_BUTTON, "hover:bg-white/[0.06] hover:text-cream")}
        >
          <Minus className="size-[15px]" strokeWidth={1.8} aria-hidden="true" />
        </button>
        <button
          ref={maxButtonRef}
          type="button"
          title={maximized ? "Restore" : "Maximize"}
          aria-label={maximized ? "Restore window" : "Maximize window"}
          onClick={() => void control("toggleMaximize")}
          className={cn(
            TITLEBAR_BUTTON,
            overlay.pressed
              ? "bg-white/[0.1] text-cream"
              : overlay.hovered
                ? "bg-white/[0.06] text-cream"
                : "hover:bg-white/[0.06] hover:text-cream",
          )}
        >
          <MaximizeGlyph maximized={maximized} />
        </button>
        <button
          type="button"
          title="Close"
          aria-label="Close Cheese"
          onClick={() => void control("close")}
          className={cn(
            TITLEBAR_BUTTON,
            "hover:bg-[#e5484d] hover:text-white focus-visible:ring-white/70",
          )}
        >
          <X className="size-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

function MaximizeGlyph({ maximized }: { maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <rect x="3.5" y="0.75" width="7.75" height="7.75" rx="1" stroke="currentColor" />
        <rect
          x="0.75"
          y="3.5"
          width="7.75"
          height="7.75"
          rx="1"
          fill="#101317"
          stroke="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
      <rect x="0.75" y="0.75" width="9.5" height="9.5" rx="1.1" stroke="currentColor" />
    </svg>
  );
}
