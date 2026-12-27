import { CheeseMark, CheeseWordmark } from "@/branding";
import { formatEndpoint } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

export function HomeMasthead() {
  const proxy = useAppStore((state) => state.proxy);
  const settings = useAppStore((state) => state.settings);
  const listening = proxy.status === "listening";
  const listen = proxy.listen ?? { host: settings.listenHost, port: settings.listenPort };

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex items-center gap-3.5">
        <CheeseMark size={34} title="Cheese" />
        <div className="min-w-0">
          <h1 aria-label="Cheese" className="leading-none">
            <CheeseWordmark height={44} />
          </h1>
          <p className="mt-1.5 font-minecraft text-body leading-snug text-cream-dim">
            Proxy Minecraft: Java Edition, capture every packet, and inspect it byte by byte.
          </p>
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-2 text-label font-medium"
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-2 rounded-full",
            listening ? "bg-mint" : "bg-cream-faint/70",
          )}
        />
        <span className="text-cream-faint">Proxy</span>
        <span className={listening ? "font-mono text-mint" : "text-cream-dim"}>
          {listening ? `Listening on ${formatEndpoint(listen.host, listen.port)}` : "Offline"}
        </span>
      </div>
    </header>
  );
}
