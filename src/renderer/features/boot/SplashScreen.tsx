import { AnimatedCheeseMark } from "@/branding";

export function SplashScreen() {
  return (
    <div
      className="relative flex h-full flex-col items-center justify-center overflow-hidden px-6"
      role="status"
      aria-live="polite"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_320px_at_50%_44%,rgba(255,138,31,0.1),transparent_72%)]"
      />

      <div className="relative flex size-24 items-center justify-center rounded-[28px] border border-white/[0.08] bg-surface-2/70 shadow-card">
        <AnimatedCheeseMark size={56} playing title="Cheese" />
      </div>

      <div className="relative mt-7 pl-[0.34em] text-[15px] font-semibold tracking-[0.34em] text-cream">
        CHEESE
      </div>
      <p className="relative mt-2 text-[12.5px] text-cream-dim">Warming up the packet workbench…</p>

      <div
        aria-hidden="true"
        className="relative mt-6 h-0.5 w-40 overflow-hidden rounded-full bg-line"
      >
        <span className="skeleton-line block h-full w-full" />
      </div>
      <span className="sr-only">Loading Cheese</span>
    </div>
  );
}
