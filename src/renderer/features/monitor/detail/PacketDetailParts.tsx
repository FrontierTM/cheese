import type { AppError, ContentView } from "@shared/contracts/models";
import { ChevronLeft, ChevronRight, RefreshCw, Search, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { CheeseMark } from "@/branding";
import { Button } from "@/renderer/components/ui/actions/Button";

const VIEW_LABEL: Record<ContentView, string> = { strings: "Strings", json: "JSON", hex: "Hex" };

const STEP_BUTTON =
  "inline-flex size-6 items-center justify-center rounded-md border border-line bg-surface-2/70 text-cream-dim outline-none transition-colors hover:border-line-strong hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-35";

export function MatchBar({
  view,
  navigable,
  total,
  index,
  previewTruncated,
  capped,
  otherViews,
  onStep,
}: {
  view: ContentView;
  navigable: number;
  total: number;
  index: number;
  previewTruncated: boolean;
  capped: boolean;
  otherViews: readonly ContentView[];
  onStep: (delta: number) => void;
}) {
  const label = VIEW_LABEL[view];
  const outsidePreview = Math.max(0, total - navigable);
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line/70 bg-cheese/[0.05] px-4 py-2 sm:px-5"
    >
      <span className="inline-flex items-center gap-1.5 text-[11.5px] text-cream-dim">
        <Search className="size-3.5 shrink-0 text-cheese-soft" aria-hidden="true" />
        {navigable > 0 ? (
          <>
            <span>Match</span>{" "}
            <span className="font-mono font-medium tabular-nums text-cream">
              {index + 1} of {navigable}
            </span>{" "}
            <span className="text-cream-faint">in {label}</span>
          </>
        ) : (
          <>
            <span className="font-medium text-cream">No matches in {label}</span>
            {total > 0 ? (
              <>
                {" "}
                <span className="text-cream-faint">inside the 64 KB preview</span>
              </>
            ) : null}
          </>
        )}
      </span>

      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={navigable <= 1}
          aria-label={`Previous match in ${label}`}
          title="Previous match"
          className={STEP_BUTTON}
        >
          <ChevronLeft className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={navigable <= 1}
          aria-label={`Next match in ${label}`}
          title="Next match"
          className={STEP_BUTTON}
        >
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </button>
      </span>

      {navigable === 0 && otherViews.length > 0 ? (
        <span className="text-[10.5px] text-cream-faint">
          Matches were found in {otherViews.map((other) => VIEW_LABEL[other]).join(", ")} — use the
          tab badges to switch.
        </span>
      ) : null}

      {view === "json" && previewTruncated ? (
        <span className="text-[10.5px] text-amber-200/80">
          {navigable > 0
            ? "Matches beyond the 64 KB preview appear after loading the full JSON tree."
            : "Render the full JSON tree to reveal matches beyond the 64 KB preview."}
        </span>
      ) : null}

      {outsidePreview > 0 && view !== "json" ? (
        <span className="ml-auto font-mono text-[10.5px] tabular-nums text-amber-200/80">
          {outsidePreview} more outside the 64 KB preview
        </span>
      ) : null}
      {capped ? (
        <span className="font-mono text-[10.5px] text-amber-200/80">Match list capped</span>
      ) : null}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div
      role="tabpanel"
      aria-busy="true"
      aria-label="Loading packet detail"
      className="flex min-h-0 flex-1 flex-col gap-2.5 border-t border-line/60 px-4 pb-5 pt-4 sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="skeleton-line h-3 w-28 rounded" />
        <div className="skeleton-line h-7 w-20 rounded-lg" />
      </div>
      <div className="mt-2 space-y-2.5">
        {[92, 76, 84, 63, 88, 71, 80, 57, 86, 68].map((width) => (
          <div key={width} className="skeleton-line h-3 rounded" style={{ width: `${width}%` }} />
        ))}
      </div>
      <span className="sr-only">Loading packet detail…</span>
    </div>
  );
}

export function DetailErrorState({ error, onRetry }: { error: AppError; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 border-t border-line/60 px-6 py-8 text-center"
    >
      <span
        className="inline-flex size-11 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/[0.08] text-amber-300"
        aria-hidden="true"
      >
        <TriangleAlert className="size-5" />
      </span>
      <div>
        <p className="text-[14px] font-semibold text-cream">Couldn't load this packet</p>
        <p className="mx-auto mt-1 max-w-[360px] break-words text-[12.5px] leading-relaxed text-cream-dim">
          {error.message}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        icon={<RefreshCw className="size-3.5" aria-hidden="true" />}
        onClick={onRetry}
      >
        Try again
      </Button>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line bg-surface-2 px-1 font-mono text-[10px] text-cream-dim">
      {children}
    </kbd>
  );
}

export function DetailEmpty() {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-6 py-10 text-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(420px_240px_at_50%_42%,rgba(255,138,31,0.07),transparent_70%)]"
      />

      <div className="relative flex flex-col items-center">
        <div className="relative mb-5 flex size-16 items-center justify-center rounded-2xl border border-white/[0.07] bg-surface-2/70 shadow-card">
          <CheeseMark size={32} className="opacity-70" title="Cheese" />
        </div>

        <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-cream">
          No packets selected.
        </h2>
        <p className="mt-2 max-w-[330px] text-[13px] leading-relaxed text-cream-dim">
          Select a packet on the left to inspect its bytes, fields, and printable strings.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] text-cream-faint">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>/</Kbd>
            Search packets
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            Browse
          </span>
        </div>
      </div>
    </div>
  );
}
