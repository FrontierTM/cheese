import { AnimatedCheeseMark } from "@/branding";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

export function HomeMasthead() {
  const proxy = useAppStore((state) => state.proxy);
  const settings = useAppStore((state) => state.settings);
  const listening = proxy.status === "listening";
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-5">
      <div className="flex items-center gap-4">
        <div
          className={cn(
            "relative flex size-[60px] shrink-0 items-center justify-center rounded-2xl border shadow-card",
            "border-white/[0.07] bg-[linear-gradient(180deg,rgba(255,255,255,0.055),rgba(255,255,255,0.015))]",
          )}
        >
          <AnimatedCheeseMark size={42} playing title="Cheese" />
        </div>
        <div className="min-w-0">
          <h1 className="text-[30px] font-semibold leading-none tracking-[-0.03em] text-cream sm:text-[34px]">
            Cheese
          </h1>
          <p className="mt-2 max-w-[460px] text-[13px] leading-relaxed text-cream-dim">
            Proxy your Minecraft Java client, capture every packet, and inspect each byte in flight.
          </p>
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        className={cn(
          "inline-flex items-center gap-2.5 rounded-full border px-3.5 py-2 text-[12px] font-medium",
          listening
            ? "border-mint/30 bg-mint/[0.07] text-mint"
            : "border-line bg-surface/70 text-cream-dim",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex size-2 rounded-full",
            listening ? "live-dot bg-mint" : "bg-cream-faint/70",
          )}
        />
        <span className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-cream-faint">
          Proxy
        </span>
        <span className={listening ? "text-mint" : "text-cream-dim"}>
          {listening ? `Listening on ${formatEndpoint(listen.host, listen.port)}` : "Offline"}
        </span>
      </div>
    </header>
  );
}
